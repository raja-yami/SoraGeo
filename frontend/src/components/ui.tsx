"use client";

// Potongan antarmuka yang dipakai dashboard dan portal pembeli.
import { WarningCircleIcon } from "@phosphor-icons/react/ssr";
import { type ReactNode, useEffect, useRef, useState } from "react";

export const primaryButton =
  "inline-flex min-h-11 items-center justify-center rounded-md bg-bawang-700 px-4 py-2 font-semibold text-white transition-colors hover:bg-bawang-800 disabled:cursor-not-allowed disabled:bg-slate-500";

export const secondaryButton =
  "inline-flex min-h-11 items-center justify-center rounded-md border border-slate-400 bg-white px-4 py-2 font-medium transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:text-slate-500";

export const textInput =
  "block w-full rounded-md border border-slate-400 bg-white px-3 py-2.5 placeholder:text-slate-500 aria-invalid:border-red-700";

export function ErrorNote({ children }: { children: ReactNode }) {
  return (
    <div
      role="alert"
      className="flex gap-2.5 rounded-md bg-red-50 px-3 py-2.5 text-red-800"
    >
      <WarningCircleIcon
        aria-hidden="true"
        weight="fill"
        className="mt-0.5 size-5 shrink-0"
      />
      <p>{children}</p>
    </div>
  );
}

// Keputusan utama selalu terlihat tanpa perlu menggulir sampai bawah.
export function ActionBar({ children }: { children: ReactNode }) {
  return (
    <div className="sticky bottom-0 z-10 -mx-5 mt-6 flex flex-wrap gap-x-2 gap-y-3 border-t border-slate-300 bg-white px-5 py-3">
      {children}
    </div>
  );
}

// Rincian bergaya nota: garis tebal di atas dan bawah, garis putus antarbaris.
export function Note({ children }: { children: ReactNode }) {
  return <dl className="border-y-2 border-slate-900">{children}</dl>;
}

export function NoteRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-dashed border-slate-400 py-3">
      <dt className="text-slate-700">{label}</dt>
      <dd className="text-right font-medium tabular-nums">{value}</dd>
    </div>
  );
}

export function NoteTotal({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 py-4">
      <dt className="font-medium">{label}</dt>
      <dd className="ml-auto text-3xl font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

interface NumberFieldProps {
  id: string;
  label: string;
  value: number;
  onChange: (value: number) => void;
  setInvalid: (id: string, invalid: boolean) => void;
  decimals?: number;
  error?: string | null;
  hint?: string | null;
}

// Jangan hapus pemisah sebelum formatnya dipastikan benar.
export function parseAmount(text: string, decimals: number): number | null {
  if (text === "") return 0;
  if (!/^(?:\d+|[1-9]\d{0,2}(?:\.\d{3})+)(?:,\d+)?$/.test(text)) return null;
  const [whole, fraction = ""] = text.split(",");
  const digits = whole.replaceAll(".", "");
  if (digits.length > 7 || fraction.length > decimals) return null;
  const value = Number(digits + "." + fraction);
  return value <= 1_000_000 ? value : null;
}

export function useNumberErrors() {
  const [errors, setErrors] = useState<Record<string, boolean>>({});
  function setInvalid(id: string, invalid: boolean) {
    setErrors((current) => ({ ...current, [id]: invalid }));
  }
  return { errors, setInvalid, hasErrors: Object.values(errors).some(Boolean) };
}

// Sengaja bukan type="number": "33.000" akan terbaca sebagai 33.
export function NumberField({
  id,
  label,
  value,
  onChange,
  setInvalid,
  decimals = 0,
  error = null,
  hint = null,
}: NumberFieldProps) {
  // Teks yang sedang diketik disimpan terpisah, supaya "12," tidak langsung berubah jadi "12".
  const [draft, setDraft] = useState<string | null>(null);
  const formatted = value.toLocaleString("id-ID", { maximumFractionDigits: decimals });
  const invalid = draft !== null && parseAmount(draft, decimals) === null;
  const message = invalid
    ? decimals
      ? "Maksimal 1.000.000 kg. Gunakan koma, misalnya 12,5 atau 12,25."
      : "Isi rupiah bulat hingga 1.000.000, misalnya 33.000."
    : error ?? hint;
  return (
    <div>
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <input
        id={id}
        type="text"
        inputMode={decimals > 0 ? "decimal" : "numeric"}
        autoComplete="off"
        value={draft ?? formatted}
        onChange={(event) => {
          const text = event.target.value;
          const amount = parseAmount(text, decimals);
          setDraft(text);
          setInvalid(id, amount === null);
          if (amount !== null) onChange(amount);
        }}
        onBlur={() => {
          if (!invalid) setDraft(null);
        }}
        aria-invalid={invalid || error !== null}
        aria-describedby={message ? `${id}-message` : undefined}
        className={`${textInput} mt-1 tabular-nums`}
      />
      {message && (
        <p
          id={`${id}-message`}
          className={`mt-1 text-sm ${invalid || error ? "text-red-800" : "text-amber-900"}`}
        >
          {message}
        </p>
      )}
    </div>
  );
}

interface ConfirmActionProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  trigger: string;
  question: string;
  confirm: string;
  dismiss: string;
  busy: boolean;
  onConfirm: () => void;
}

// Tindakan yang tidak bisa dibatalkan meminta konfirmasi di tempat, tanpa dialog.
export function ConfirmAction({
  open,
  onOpenChange,
  trigger,
  question,
  confirm,
  dismiss,
  busy,
  onConfirm,
}: ConfirmActionProps) {
  // Setelah ditutup, fokus kembali ke tombol pembukanya, bukan hilang ke awal halaman.
  const triggerRef = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(open);
  useEffect(() => {
    if (wasOpen.current && !open) triggerRef.current?.focus();
    wasOpen.current = open;
  }, [open]);

  if (!open) {
    return (
      <button
        ref={triggerRef}
        type="button"
        onClick={() => onOpenChange(true)}
        disabled={busy}
        className={secondaryButton}
      >
        {trigger}
      </button>
    );
  }
  return (
    <div className="w-full rounded-md bg-slate-100 p-4">
      <p>{question}</p>
      <div className="mt-3 flex flex-wrap gap-3">
        <button
          type="button"
          onClick={onConfirm}
          disabled={busy}
          className={primaryButton}
        >
          {confirm}
        </button>
        <button
          type="button"
          autoFocus
          onClick={() => onOpenChange(false)}
          disabled={busy}
          className={secondaryButton}
        >
          {dismiss}
        </button>
      </div>
    </div>
  );
}
