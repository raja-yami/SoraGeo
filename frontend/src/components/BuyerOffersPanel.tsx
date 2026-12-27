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
        setData(latest);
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
  }, [runId, waiting]);

  async function continueRun() {
    setContinuing(true);
    setContinueError(null);
    try {
      setData(await continueToGate2(runId));
    } catch (cause) {
      setContinueError(messageOf(cause));
    } finally {
      setContinuing(false);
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
      <h2 id="offers-title" className="text-2xl font-semibold">
        Menunggu balasan pembeli
      </h2>
      <p role="status" className="mt-1 text-slate-700">
        {data.replied_count} dari {data.total_count} pembeli sudah membalas.
      </p>

      <ul className="mt-5 divide-y divide-slate-300 border-y border-slate-300">
        {data.offers.map((offer) => (
          <OfferRow
            key={offer.buyer_id}
            offer={offer}
            closed={!data.can_continue}
          />
        ))}
      </ul>

      {error && (
        <div className="mt-4">
          <ErrorNote>{error}</ErrorNote>
        </div>
      )}

      {data.can_continue && (
        <ActionBar>
          <ConfirmAction
            open={confirming}
            onOpenChange={setConfirming}
            trigger="Lanjut tanpa menunggu"
            question={
              unanswered > 0
                ? `Penawaran untuk ${unanswered} pembeli yang belum membalas akan ditutup dan tidak bisa dibuka lagi.`
                : "Semua pembeli sudah membalas, tetapi agen belum lanjut."
            }
            confirm={continuing ? "Melanjutkan…" : "Tutup dan lanjut"}
            dismiss="Tetap menunggu"
            busy={continuing}
            onConfirm={continueRun}
          />
        </ActionBar>
      )}
    </section>
  );
}

function OfferRow({ offer, closed }: { offer: RunOffer; closed: boolean }) {
  return (
    <li className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 py-4">
      <div className="min-w-0">
        <p className="font-medium">{offer.buyer_name}</p>
        <p className="text-sm text-slate-700">
          Ditawari {formatKg(offer.offered_kg)},{" "}
          {formatRupiah(offer.offered_price_per_kg)} per kg
        </p>
        <p className="mt-1 break-words">{replySummary(offer, closed)}</p>
      </div>
      {!offer.reply && !closed && (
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

function replySummary({ reply }: RunOffer, closed: boolean): string {
  if (!reply) return closed ? "Ditutup tanpa balasan" : "Belum membalas";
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
