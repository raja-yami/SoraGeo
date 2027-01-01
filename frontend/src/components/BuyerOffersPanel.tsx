"use client";

// Panel dashboard saat status run "waiting_buyer": tautan tiap pembeli, balasan yang
// masuk, dan pilihan lanjut ke Gate 2. Juri tidak menerima Telegram tim, jadi tautan
// di panel ini adalah cara mereka mencoba peran pembeli.
import { ArrowSquareOutIcon } from "@phosphor-icons/react/ssr";
import { useEffect, useRef, useState } from "react";
import { ApiError, continueToGate2, getRunOffers } from "../lib/api";
import { formatKg, formatRupiah } from "../lib/format";
import type { RunOffer, RunOffersResponse } from "../types/contract";
import { ActionBar, ConfirmAction, ErrorNote } from "./ui";

const POLL_INTERVAL_MS = 3000;

interface BuyerOffersPanelProps {
  runId: string;
  // Dipanggil sekali saat run siap untuk Gate 2. Muat ulang data run di sini.
  onReadyForGate2: () => void;
}

export function BuyerOffersPanel({
  runId,
  onReadyForGate2,
}: BuyerOffersPanelProps) {
  const [data, setData] = useState<RunOffersResponse | null>(null);
  // Dipisah supaya galat tombol tidak terhapus oleh pemantauan yang berhasil 3 detik kemudian.
  const [loadError, setLoadError] = useState<string | null>(null);
  const [continueError, setContinueError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [continuing, setContinuing] = useState(false);

  const sent = useRef(false);
  const [readAttempt, setReadAttempt] = useState(0);
  const onReadyRef = useRef(onReadyForGate2);
  useEffect(() => {
    onReadyRef.current = onReadyForGate2;
  }, [onReadyForGate2]);

  const waiting = data === null || data.can_continue;
  useEffect(() => {
    if (!waiting) {
      onReadyRef.current();
      return;
    }
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const latest = await getRunOffers(runId);
        if (!active) return;
        if (!Array.isArray(latest?.offers) || typeof latest.can_continue !== "boolean" ||
            latest.offers.length !== latest.total_count || latest.run_id !== runId) {
          throw new Error();
        }
        setData(current => current?.can_continue === false ? current : latest);
        setLoadError(null);
      } catch (cause) {
        if (!active) return;
        setLoadError(messageOf(cause));
        // Penjualannya memang tidak ada, jadi percuma ditanyakan terus.
        if (cause instanceof ApiError && cause.status === 404) return;
      }
      timer = setTimeout(poll, POLL_INTERVAL_MS);
    }
    void poll();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [runId, waiting, readAttempt]);

  async function continueRun() {
    if (sent.current) return;
    sent.current = true;
    const warning = "Kelanjutan belum pasti. Jangan kirim ulang. Status diperiksa otomatis.";
    const timer = setTimeout(() => {
      setConfirming(false);
      setContinueError(warning);
    }, 12000);
    setContinuing(true);
    setContinueError(null);
    try {
      const result = await continueToGate2(runId);
      if (result.run_id !== runId || !Array.isArray(result.offers) ||
          result.offers.length !== result.total_count || result.can_continue !== false) throw new Error();
      setContinueError(null);
      setData(current => current?.can_continue === false ? current : result);
    } catch (cause) {
      if (cause instanceof ApiError && [400, 422].includes(cause.status)) {
        sent.current = false;
        setContinueError(messageOf(cause));
      } else {
        setContinueError(warning);
      }
    } finally {
      clearTimeout(timer);
      if (!sent.current) setContinuing(false);
      setConfirming(false);
    }
  }

  const error = continueError ?? loadError;
  if (!data) {
    return (
      <section aria-label="Balasan pembeli">
        <p role={error ? "alert" : "status"}>{error ?? "Memuat penawaran…"}</p>
      </section>
    );
  }

  const unanswered = data.total_count - data.replied_count;

  return (
    <section aria-labelledby="offers-title">
      <OfferList data={data} />

      {error && (
        <div className="mt-4">
          <ErrorNote>{error}</ErrorNote>
        </div>
      )}

      {data.can_continue && continuing && continueError && (
        <button type="button" className="min-h-11 font-medium underline"
          onClick={() => setReadAttempt(current => current + 1)}>
          Periksa status
        </button>
      )}
      {data.can_continue && data.offers.length > 0 && !(continuing && continueError) && (
        <ActionBar>
          <ConfirmAction
            open={confirming}
            onOpenChange={setConfirming}
            trigger="Lanjut tanpa menunggu"
            question={`Lanjutkan dengan balasan yang sudah masuk? Tautan penawaran bagi pembeli yang belum membalas akan ditutup permanen. Saat terakhir diperiksa, ${unanswered} pembeli belum membalas.`}
            confirm={continuing ? "Melanjutkan…" : "Lanjutkan"}
            dismiss="Tetap menunggu"
            busy={continuing}
            onConfirm={continueRun}
          />
        </ActionBar>
      )}
    </section>
  );
}

export function OfferList({ data }: { data: RunOffersResponse }) {
  const notified = data.offers.filter((offer) => offer.notified === true).length;
  const unanswered = data.total_count - data.replied_count;

  return (
    <>
      <h2 id="offers-title" className="text-2xl font-semibold">
        Balasan pembeli
      </h2>
      <p role="status" className="mt-1 text-slate-700">
        {data.total_count} penawaran dibuat. Notifikasi berhasil untuk {notified} pembeli,{" "}
        {data.total_count - notified} belum terkonfirmasi.{" "}
        {data.replied_count} dari {data.total_count} pembeli sudah membalas.
        {!data.can_continue && unanswered > 0 && (
          <> Tautan penawaran untuk {unanswered} pembeli yang belum membalas sudah ditutup permanen.</>
        )}
      </p>

      <ul className="mt-5 divide-y divide-slate-300 border-y border-slate-300">
        {data.offers.map((offer) => (
          <OfferRow
            key={offer.buyer_id}
            offer={offer}
          />
        ))}
      </ul>

    </>
  );
}

function OfferRow({ offer }: { offer: RunOffer }) {
  return (
    <li className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 py-4">
      <div className="min-w-0">
        <p className="font-medium">{offer.buyer_name}</p>
        <p className="text-sm text-slate-700">
          Ditawari {formatKg(offer.offered_kg)},{" "}
          {formatRupiah(offer.offered_price_per_kg)} per kg
        </p>
        <p className="mt-1 break-words">{replySummary(offer)}</p>
        <p className="text-sm text-slate-700">
          {offer.notified ? "Notifikasi berhasil dikirim" : "Pengiriman notifikasi belum terkonfirmasi"}
        </p>
      </div>
      {!offer.reply && offer.portal_path?.startsWith("/buyer-reply/") && (
        <a
          href={offer.portal_path}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1.5 font-medium text-bawang-700 underline underline-offset-4 hover:text-bawang-800"
        >
          Buka halaman pembeli
          <ArrowSquareOutIcon aria-hidden="true" className="size-4" />
          <span className="sr-only"> {offer.buyer_name} di tab baru</span>
        </a>
      )}
    </li>
  );
}

function replySummary({ reply }: RunOffer): string {
  if (!reply) return "Belum ada balasan tercatat";
  const note = reply.buyer_note ? ` Catatan: ${reply.buyer_note}` : "";
  switch (reply.action) {
    case "accept":
      return `Menerima.${note}`;
    case "counter":
      return `Menawar ${formatKg(reply.agreed_kg)}, ${formatRupiah(reply.agreed_price_per_kg)} per kg.${note}`;
    case "decline":
      return `Menolak.${note}`;
  }
}

function messageOf(error: unknown): string {
  return error instanceof ApiError
    ? error.message
    : "Penawaran belum bisa dimuat. Muat ulang halaman ini.";
}
