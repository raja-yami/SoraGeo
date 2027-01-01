"use client";

// Halaman pembeli: baca penawaran, lalu terima, tawar, atau tolak satu kali.
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { ApiError, getOffer, sendBuyerReply } from "../lib/api";
import {
  formatCommodity,
  formatDate,
  formatDateTime,
  formatKg,
  formatRupiah,
} from "../lib/format";
import type {
  BuyerReplyAction,
  BuyerWebhookRequest,
  PublicOffer,
} from "../types/contract";
import {
  ErrorNote,
  Note,
  NoteRow,
  NoteTotal,
  NumberField,
  useNumberErrors,
  primaryButton,
  secondaryButton,
  textInput,
} from "./ui";

const CHOICES: { action: BuyerReplyAction; label: string; hint: string }[] = [
  {
    action: "accept",
    label: "Terima",
    hint: "Setuju dengan jumlah dan harga di atas",
  },
  {
    action: "counter",
    label: "Tawar",
    hint: "Usulkan jumlah atau harga lain",
  },
  { action: "decline", label: "Tolak", hint: "Tidak membeli kali ini" },
];

const REPLY_TITLES: Record<BuyerReplyAction, string> = {
  accept: "Penawaran diterima",
  counter: "Tawaran terkirim",
  decline: "Penawaran ditolak",
};

const NOTE_MAX_LENGTH = 300;

export function offerState(offer: PublicOffer, now: number) {
  if (offer.reply || offer.state === "replied") return "replied";
  if (offer.state === "closed" || offer.state === "expired") return offer.state;
  if (offer.state !== "open") return "unknown";
  const deadline = Date.parse(offer.expires_at);
  if (!Number.isFinite(deadline)) return "unknown";
  return now >= deadline ? "expired" : "open";
}

export function BuyerReplyPortal({ token }: { token: string }) {
  const [offer, setOffer] = useState<PublicOffer | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const revision = useRef(0);
  const load = useCallback(async () => {
    const current = ++revision.current;
    setLoadError(null);
    try {
      const next = await getOffer(token);
      if (current === revision.current) setOffer(next);
    } catch (error) {
      if (current === revision.current) setLoadError(messageOf(error));
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!offer || offer.state !== "open") return;
    const delay = Date.parse(offer.expires_at) - Date.now();
    if (!Number.isFinite(delay)) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, delay));
    return () => clearTimeout(timer);
  }, [offer]);

  if (loadError && !offer) {
    return (
      <div role="alert">
        <h1 className="text-2xl font-semibold">
          Penawaran belum bisa ditampilkan
        </h1>
        <p className="mt-2 text-slate-700">{loadError}</p>
        <button
          type="button"
          onClick={load}
          className={`${secondaryButton} mt-5`}
        >
          Muat ulang
        </button>
      </div>
    );
  }
  if (!offer) {
    return <p role="status">Memuat penawaran…</p>;
  }

  return (
    <>
      <OfferNote offer={offer} />
      {loadError && <ErrorNote>{loadError}</ErrorNote>}
      {offerState(offer, now) === "open" ? (
        <ReplyForm
          token={token}
          offer={offer}
          onReplied={(result) => {
            revision.current++;
            setLoadError(null);
            setOffer(result);
          }}
          onOutdated={load}
        />
      ) : (
        <OfferResult offer={offer} now={now} />
      )}
    </>
  );
}

export function OfferNote({ offer }: { offer: PublicOffer }) {
  return (
    <section aria-labelledby="offer-title">
      <h1 id="offer-title" className="text-2xl font-semibold">
        Penawaran {formatCommodity(offer.commodity)}
      </h1>
      <p className="mt-1 text-slate-700">Untuk {offer.buyer_name}</p>

      <div className="mt-6">
        <Note>
          <NoteRow label="Jumlah" value={formatKg(offer.offered_kg)} />
          <NoteRow
            label="Harga per kg"
            value={formatRupiah(offer.offered_price_per_kg)}
          />
          {offer.harvest_date && (
            <NoteRow
              label="Perkiraan panen"
              value={formatDate(offer.harvest_date)}
            />
          )}
          <NoteTotal
            label="Estimasi total"
            value={formatRupiah(offer.offered_kg * offer.offered_price_per_kg)}
          />
        </Note>
      </div>
    </section>
  );
}

interface ReplyFormProps {
  token: string;
  offer: PublicOffer;
  onReplied: (offer: PublicOffer) => void;
  onOutdated: () => void;
}

export function ReplyForm({ token, offer, onReplied, onOutdated }: ReplyFormProps) {
  const maxKg = offer.offered_kg;
  const [action, setAction] = useState<BuyerReplyAction | null>(null);
  const { setInvalid, hasErrors } = useNumberErrors();
  const [kg, setKg] = useState(maxKg);
  const [price, setPrice] = useState(offer.offered_price_per_kg);
  const [note, setNote] = useState("");
  const lock = useRef(false);
  const [uncertain, setUncertain] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const kgError =
    kg < 1
      ? "Isi jumlah minimal 1 kg."
      : kg > maxKg
        ? `Jumlah paling banyak ${formatKg(maxKg)}, sesuai penawaran.`
        : null;
  const priceError = price < 1 ? "Isi harga per kg." : null;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (sending || lock.current) return;
    if (offerState(offer, Date.now()) !== "open") {
      onOutdated();
      return;
    }
    if (!action) {
      setError("Pilih terima, tawar, atau tolak dulu.");
      return;
    }
    if (action === "counter" && (hasErrors || kgError || priceError)) {
      setError("Perbaiki jumlah atau harga dulu.");
      return;
    }

    const payload: BuyerWebhookRequest = { offer_token: token, action };
    if (action === "counter") {
      payload.agreed_kg = kg;
      payload.agreed_price_per_kg = price;
    }
    if (note.trim()) {
      payload.buyer_note = note.trim();
    }

    lock.current = true;
    const timer = setTimeout(() => setUncertain(true), 12000);
    setSending(true);
    setError(null);
    try {
      const result = (await sendBuyerReply(payload)).offer;
      if (!result?.reply) throw new Error();
      onReplied(result);
    } catch (cause) {
      if (cause instanceof ApiError && [409, 410].includes(cause.status)) {
        setUncertain(true);
        // Penawaran sudah dijawab, ditutup, atau lewat tenggat: tampilkan status terbarunya.
        onOutdated();
      } else if (cause instanceof ApiError && [400, 422].includes(cause.status)) {
        lock.current = false;
        setUncertain(false);
        setSending(false);
        setError(messageOf(cause));
      } else {
        setUncertain(true);
      }
    } finally {
      clearTimeout(timer);
    }
  }

  if (uncertain) {
    return <div role="alert" className="mt-5">
      Jawaban belum bisa dipastikan. Balasan dengan pilihan, jumlah, dan harga yang sama hanya tercatat sekali.{" "}
      <button type="button" className={secondaryButton} onClick={onOutdated}>Periksa status</button>
    </div>;
  }

  return (
    <form onSubmit={submit} noValidate className="mt-7">
      <fieldset>
        <legend className="text-lg font-semibold">Jawaban</legend>
        <div className="mt-3 divide-y divide-slate-300 overflow-hidden rounded-md border border-slate-400">
          {CHOICES.map((choice) => (
            <label
              key={choice.action}
              className="flex min-h-14 cursor-pointer items-center gap-3 px-4 py-3 hover:bg-slate-50 has-checked:bg-bawang-50"
            >
              <input
                type="radio"
                name="action"
                value={choice.action}
                checked={action === choice.action}
                onChange={() => {
                  setAction(choice.action);
                  setError(null);
                }}
                className="size-5 shrink-0 accent-bawang-700"
              />
              <span>
                <span className="block font-medium">{choice.label}</span>
                <span className="block text-sm text-slate-700">
                  {choice.hint}
                </span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      <div hidden={action !== "counter"} className="mt-5 grid grid-cols-2 gap-4 [&[hidden]]:hidden">
          <NumberField
            setInvalid={setInvalid}
            id="counter-kg"
            label="Jumlah (kg)"
            value={kg}
            decimals={2}
            onChange={(value) => {
              setKg(value);
              setError(null);
            }}
            error={kgError}
          />
          <NumberField
            setInvalid={setInvalid}
            id="counter-price"
            label="Harga per kg (Rp)"
            value={price}
            onChange={(value) => {
              setPrice(value);
              setError(null);
            }}
            error={priceError}
          />
          <p className="col-span-2 flex items-baseline justify-between">
            <span>Estimasi total tawaran</span>
            <output className="text-xl font-semibold tabular-nums">
              {hasErrors ? "-" : formatRupiah(kg * price)}
            </output>
          </p>
      </div>

      {action && (
        <div className="mt-5">
          <label htmlFor="buyer-note" className="font-medium">
            Catatan (opsional)
          </label>
          <textarea
            id="buyer-note"
            rows={3}
            maxLength={NOTE_MAX_LENGTH}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder="cth: kirim sebelum jam 9 pagi"
            className={`${textInput} mt-1.5`}
          />
        </div>
      )}

      {error && (
        <div className="mt-5">
          <ErrorNote>{error}</ErrorNote>
        </div>
      )}

      <button
        type="submit"
        disabled={sending || (action === "counter" && !!(hasErrors || kgError || priceError))}
        className={`${primaryButton} mt-6 min-h-12 w-full`}
      >
        {sending ? "Mengirim…" : submitLabel(action, offer)}
      </button>
      <p className="mt-3 text-sm text-slate-700">
        Jawaban tidak bisa diubah setelah dikirim. Batas menjawab{" "}
        {formatDateTime(offer.expires_at)}.
      </p>
    </form>
  );
}

function OfferResult({ offer, now }: { offer: PublicOffer; now: number }) {
  const state = offerState(offer, now);
  if (state === "unknown" || (state === "replied" && !offer.reply)) {
    return <p role="alert">Data penawaran belum lengkap. Muat ulang untuk memeriksa status.</p>;
  }
  const { reply } = offer;
  if (!reply) {
    return (
      <section role="status" className="mt-7">
        <h2 className="text-lg font-semibold">
          {state === "expired"
            ? "Batas menjawab sudah lewat"
            : "Penawaran sudah ditutup"}
        </h2>
        <p className="mt-1 text-slate-700">
          {state === "closed"
            ? "Koperasi sudah melanjutkan penjualan tanpa balasan Anda. Tautan penawaran ini ditutup permanen."
            : Number.isFinite(Date.parse(offer.expires_at))
              ? `Penawaran ini berlaku sampai ${formatDateTime(offer.expires_at)}.`
              : "Batas waktu untuk membalas penawaran ini sudah berakhir."}
        </p>
      </section>
    );
  }

  return (
    <section role="status" className="mt-7">
      <h2 className="text-lg font-semibold">{REPLY_TITLES[reply.action]}</h2>
      {reply.action !== "decline" && (
        <p className="mt-1">
          {formatKg(reply.agreed_kg)} dengan harga{" "}
          {formatRupiah(reply.agreed_price_per_kg)} per kg, estimasi total{" "}
          {formatRupiah(reply.agreed_kg * reply.agreed_price_per_kg)}.
        </p>
      )}
      {reply.buyer_note && (
        <p className="mt-1 break-words">Catatan: {reply.buyer_note}</p>
      )}
      <p className="mt-2 text-slate-700">
        Dikirim {formatDateTime(reply.replied_at)}.{" "}
        {reply.action === "decline"
          ? "Tidak ada yang perlu dilakukan lagi."
          : "Koperasi akan memeriksanya sebelum pesanan dikunci."}
      </p>
    </section>
  );
}

function submitLabel(
  action: BuyerReplyAction | null,
  offer: PublicOffer,
): string {
  switch (action) {
    case "accept":
      return `Terima ${formatKg(offer.offered_kg)}`;
    case "counter":
      return "Kirim tawaran";
    case "decline":
      return "Tolak penawaran";
    default:
      return "Kirim jawaban";
  }
}

function messageOf(error: unknown): string {
  return error instanceof ApiError
    ? error.message
    : "Ada gangguan di halaman ini. Muat ulang, lalu coba lagi.";
}
