"use client";

import Link from "next/link";
import { type FormEvent, use, useEffect, useMemo, useState } from "react";
import { getRun, sendBuyerReply } from "../../../lib/api";
import {
  mockBuyersGeoJson,
  mockBuyerWebhookResponse,
  mockRunGate1,
  mockRunGate2,
  mockRunGate2SingleBuyer,
} from "../../../lib/mockData";
import type {
  AgentRunResponse,
  AllocationItem,
  BuyerReplyAction,
  BuyerReplyItem,
  BuyerWebhookRequest,
  BuyerWebhookResponse,
} from "../../../types/contract";

interface BuyerReplyPageProps {
  params: Promise<{ runId: string }>;
}

interface BuyerOption {
  buyer_id: string;
  buyer_name: string;
  offered_kg: number;
  offered_price_per_kg: number;
}

const ACTION_OPTIONS: {
  value: BuyerReplyAction;
  title: string;
  description: string;
}[] = [
  {
    value: "accept",
    title: "Terima Penawaran (accept)",
    description: "Setujui volume dan harga sesuai penawaran koperasi.",
  },
  {
    value: "counter",
    title: "Ajukan Negosiasi (counter)",
    description: "Tawarkan penyesuaian volume (kg) atau harga per kg.",
  },
  {
    value: "decline",
    title: "Tolak Penawaran (decline)",
    description: "Tidak mengambil pasokan pada periode panen ini.",
  },
];

function formatRupiah(amount: number): string {
  return `Rp${Math.round(amount).toLocaleString("id-ID")}`;
}

function getSessionRunKey(runId: string): string {
  return `sora_mock_run_${runId}`;
}

function findFallbackMockRun(runId: string): AgentRunResponse {
  if (typeof window !== "undefined") {
    try {
      const raw = window.sessionStorage.getItem(getSessionRunKey(runId));
      if (raw) {
        return JSON.parse(raw) as AgentRunResponse;
      }
    } catch {
      // Abaikan bila sessionStorage tidak dapat diakses
    }
  }

  const knownMocks = [mockRunGate1, mockRunGate2SingleBuyer, mockRunGate2];
  const matched = knownMocks.find((item) => item.run_id === runId);
  if (matched) {
    return matched;
  }

  return {
    ...mockRunGate1,
    run_id: runId,
  };
}

function persistLocalBuyerReply(
  baseRun: AgentRunResponse,
  payload: BuyerWebhookRequest,
  buyerName: string,
): void {
  if (typeof window === "undefined") {
    return;
  }

  try {
    const nowIso = new Date().toISOString();
    const otherReplies = baseRun.buyer_replies.filter(
      (item) => item.buyer_id !== payload.buyer_id,
    );
    const nextReply: BuyerReplyItem = {
      buyer_id: payload.buyer_id,
      buyer_name: buyerName,
      action: payload.action,
      agreed_kg: payload.action === "decline" ? 0 : payload.agreed_kg,
      agreed_price_per_kg:
        payload.action === "decline" ? 0 : payload.agreed_price_per_kg,
      ...(payload.buyer_note ? { buyer_note: payload.buyer_note } : {}),
      replied_at: nowIso,
    };

    const nextReplies = [...otherReplies, nextReply];
    const activeItems = nextReplies
      .filter((r) => r.action !== "decline" && r.agreed_kg > 0)
      .map((r) => ({
        buyer_id: r.buyer_id,
        buyer_name: r.buyer_name ?? r.buyer_id,
        agreed_kg: r.agreed_kg,
        agreed_price_per_kg: r.agreed_price_per_kg,
      }));

    const totalVolumeKg = activeItems.reduce(
      (acc, item) => acc + item.agreed_kg,
      0,
    );
    const totalValueIdr = activeItems.reduce(
      (acc, item) => acc + item.agreed_kg * item.agreed_price_per_kg,
      0,
    );

    const updatedRun: AgentRunResponse = {
      ...baseRun,
      status: "waiting_gate_2",
      buyer_replies: nextReplies,
      final_order: {
        order_code: `DRAFT-BRB-${nowIso.slice(0, 10).replace(/-/g, "")}-01`,
        locked_at: "",
        total_volume_kg: totalVolumeKg,
        total_value_idr: totalValueIdr,
        items: activeItems,
      },
      trace_logs: [
        ...baseRun.trace_logs,
        {
          step: "process_buyer_replies",
          status: "ok",
          timestamp: nowIso,
          summary: `Balasan ${payload.action} diterima dari ${buyerName} (${nextReply.agreed_kg.toLocaleString("id-ID")} kg @ ${formatRupiah(nextReply.agreed_price_per_kg)}/kg). Status berpindah ke waiting_gate_2.`,
        },
      ],
    };

    window.sessionStorage.setItem(
      getSessionRunKey(baseRun.run_id),
      JSON.stringify(updatedRun),
    );
    window.sessionStorage.setItem("sora_last_active_run_id", baseRun.run_id);
  } catch {
    // Abaikan bila sessionStorage dibatasi browser
  }
}

function buildBuyerOptions(allocations: AllocationItem[]): BuyerOption[] {
  if (allocations.length > 0) {
    return allocations.map((alloc) => ({
      buyer_id: alloc.buyer_id,
      buyer_name: alloc.buyer_name,
      offered_kg: alloc.allocated_kg,
      offered_price_per_kg: alloc.offer_price_per_kg,
    }));
  }

  return mockBuyersGeoJson.features.slice(0, 3).map((feature) => ({
    buyer_id: feature.properties.id,
    buyer_name: feature.properties.name,
    offered_kg: feature.properties.demand_kg_per_week,
    offered_price_per_kg: feature.properties.max_price_per_kg,
  }));
}

// Portal respon pembeli berdasarkan runId (mengirim webhook ke backend FastAPI).
export default function BuyerReplyPage({ params }: BuyerReplyPageProps) {
  const { runId } = use(params);

  const [runContext, setRunContext] = useState<AgentRunResponse>(() =>
    findFallbackMockRun(runId),
  );
  const [isLoadingRun, setIsLoadingRun] = useState<boolean>(true);
  const [isLiveBackend, setIsLiveBackend] = useState<boolean>(false);

  const buyerOptions = useMemo(
    () => buildBuyerOptions(runContext.allocations),
    [runContext.allocations],
  );

  const [selectedBuyerId, setSelectedBuyerId] = useState<string>(
    buyerOptions[0]?.buyer_id ?? "22222222-2222-4222-8222-222222222201",
  );
  const [action, setAction] = useState<BuyerReplyAction>("accept");
  const [agreedKg, setAgreedKg] = useState<number>(
    buyerOptions[0]?.offered_kg ?? 350,
  );
  const [agreedPricePerKg, setAgreedPricePerKg] = useState<number>(
    buyerOptions[0]?.offered_price_per_kg ?? 34000,
  );
  const [buyerNote, setBuyerNote] = useState<string>("");

  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [submitResponse, setSubmitResponse] =
    useState<BuyerWebhookResponse | null>(null);
  const [usedMockFallback, setUsedMockFallback] = useState<boolean>(false);

  // Ambil konteks run dari FastAPI bila online, atau gunakan mock lokal tanpa crash
  useEffect(() => {
    let cancelled = false;

    async function fetchRunContext(): Promise<void> {
      setIsLoadingRun(true);
      try {
        const liveRun = await getRun(runId);
        if (cancelled) {
          return;
        }
        setRunContext(liveRun);
        setIsLiveBackend(true);
        const liveOptions = buildBuyerOptions(liveRun.allocations);
        if (liveOptions[0]) {
          setSelectedBuyerId(liveOptions[0].buyer_id);
          setAgreedKg(liveOptions[0].offered_kg);
          setAgreedPricePerKg(liveOptions[0].offered_price_per_kg);
        }
      } catch {
        if (cancelled) {
          return;
        }
        const fallback = findFallbackMockRun(runId);
        setRunContext(fallback);
        setIsLiveBackend(false);
        const fallbackOptions = buildBuyerOptions(fallback.allocations);
        if (fallbackOptions[0]) {
          setSelectedBuyerId(fallbackOptions[0].buyer_id);
          setAgreedKg(fallbackOptions[0].offered_kg);
          setAgreedPricePerKg(fallbackOptions[0].offered_price_per_kg);
        }
      } finally {
        if (!cancelled) {
          setIsLoadingRun(false);
        }
      }
    }

    void fetchRunContext();

    return () => {
      cancelled = true;
    };
  }, [runId]);

  const selectedBuyer = useMemo(
    () =>
      buyerOptions.find((item) => item.buyer_id === selectedBuyerId) ??
      buyerOptions[0],
    [buyerOptions, selectedBuyerId],
  );

  function handleSelectBuyer(nextBuyerId: string): void {
    setSelectedBuyerId(nextBuyerId);
    setSubmitResponse(null);
    setValidationError(null);
    const target = buyerOptions.find((item) => item.buyer_id === nextBuyerId);
    if (target && action !== "decline") {
      setAgreedKg(target.offered_kg);
      setAgreedPricePerKg(target.offered_price_per_kg);
    }
  }

  function handleSelectAction(nextAction: BuyerReplyAction): void {
    setAction(nextAction);
    setValidationError(null);
    setSubmitResponse(null);
    if (nextAction === "accept" && selectedBuyer) {
      setAgreedKg(selectedBuyer.offered_kg);
      setAgreedPricePerKg(selectedBuyer.offered_price_per_kg);
    } else if (nextAction === "decline") {
      setAgreedKg(0);
    } else if (
      nextAction === "counter" &&
      agreedKg === 0 &&
      selectedBuyer
    ) {
      setAgreedKg(selectedBuyer.offered_kg);
      setAgreedPricePerKg(selectedBuyer.offered_price_per_kg);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (isSubmitting) {
      return;
    }

    if (action !== "decline") {
      if (!Number.isFinite(agreedKg) || agreedKg <= 0) {
        setValidationError(
          "Volume yang disepakati (agreed_kg) wajib lebih dari 0 kg untuk aksi accept atau counter.",
        );
        return;
      }
      if (!Number.isFinite(agreedPricePerKg) || agreedPricePerKg <= 0) {
        setValidationError(
          "Harga per kg yang disepakati (agreed_price_per_kg) wajib lebih dari Rp0.",
        );
        return;
      }
    }

    setValidationError(null);
    setSubmitResponse(null);
    setIsSubmitting(true);

    const trimmedNote = buyerNote.trim();
    const payload: BuyerWebhookRequest = {
      run_id: runId,
      buyer_id: selectedBuyerId,
      action,
      agreed_kg: action === "decline" ? 0 : Math.round(agreedKg),
      agreed_price_per_kg:
        action === "decline" ? 0 : Math.round(agreedPricePerKg),
      ...(trimmedNote.length > 0 ? { buyer_note: trimmedNote } : {}),
    };

    try {
      const response = await sendBuyerReply(payload);
      setUsedMockFallback(false);
      setIsLiveBackend(true);
      setSubmitResponse(response);
    } catch {
      persistLocalBuyerReply(
        runContext,
        payload,
        selectedBuyer?.buyer_name ?? selectedBuyerId,
      );
      setUsedMockFallback(true);
      setIsLiveBackend(false);
      setSubmitResponse({
        ...mockBuyerWebhookResponse,
        run_id: runId,
      });
    } finally {
      setIsSubmitting(false);
    }
  }

  const subtotalIdr =
    action === "decline" ? 0 : Math.max(0, agreedKg) * Math.max(0, agreedPricePerKg);

  return (
    <div className="min-h-screen bg-slate-100 px-4 py-8 text-slate-900">
      <div className="mx-auto max-w-2xl">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <Link
            href="/"
            className="inline-flex min-h-9 items-center rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
          >
            Kembali ke Dashboard Koperasi
          </Link>

          <span
            className={`inline-flex items-center rounded-md border px-2.5 py-1 text-xs font-medium ${
              isLiveBackend
                ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                : "border-amber-300 bg-amber-50 text-amber-900"
            }`}
          >
            {isLoadingRun
              ? "Memeriksa koneksi API..."
              : isLiveBackend
                ? "Terhubung ke FastAPI"
                : "Mode Simulasi Mock Lokal"}
          </span>
        </div>

        <main className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
          <div className="border-b border-slate-200 pb-4">
            <span className="inline-block rounded bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
              Koperasi Bawang Merah Brebes (SoraGeo)
            </span>
            <h1 className="mt-2 text-xl font-bold text-slate-900">
              Portal Respon Penawaran Pembeli
            </h1>
            <p className="mt-1 text-xs text-slate-600">
              Konfirmasi volume dan harga pasokan bawang merah. Respons ini
              akan meneruskan alur agen ke Approval Gate 2 koperasi.
            </p>
            <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs text-slate-600">
              <span>Run ID:</span>
              <code className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[11px] text-slate-800">
                {runId}
              </code>
              {runContext.forecast && (
                <span className="text-slate-500">
                  · Petak {runContext.forecast.plot_code} (Panen{" "}
                  {runContext.forecast.harvest_date})
                </span>
              )}
            </div>
          </div>

          <form
            onSubmit={(event) => void handleSubmit(event)}
            className="mt-5 space-y-4"
          >
            {/* Pilihan identitas pembeli */}
            <div>
              <label
                htmlFor="buyer-identity-select"
                className="block text-xs font-semibold text-slate-800"
              >
                Identitas Pembeli Penerima Penawaran
              </label>
              <select
                id="buyer-identity-select"
                value={selectedBuyerId}
                disabled={isSubmitting}
                onChange={(event) => handleSelectBuyer(event.target.value)}
                className="mt-1.5 min-h-11 w-full cursor-pointer rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-emerald-700 disabled:cursor-not-allowed disabled:bg-slate-100"
              >
                {buyerOptions.map((opt) => (
                  <option key={opt.buyer_id} value={opt.buyer_id}>
                    {opt.buyer_name} (Tawaran:{" "}
                    {opt.offered_kg.toLocaleString("id-ID")} kg @{" "}
                    {formatRupiah(opt.offered_price_per_kg)}/kg)
                  </option>
                ))}
              </select>
            </div>

            {selectedBuyer && (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
                <p className="font-semibold text-slate-900">
                  Rincian Penawaran Awal Koperasi
                </p>
                <p className="mt-1">
                  Volume ditawarkan:{" "}
                  <strong>
                    {selectedBuyer.offered_kg.toLocaleString("id-ID")} kg
                  </strong>{" "}
                  · Harga tawar:{" "}
                  <strong>
                    {formatRupiah(selectedBuyer.offered_price_per_kg)}/kg
                  </strong>{" "}
                  · Nilai:{" "}
                  <strong>
                    {formatRupiah(
                      selectedBuyer.offered_kg *
                        selectedBuyer.offered_price_per_kg,
                    )}
                  </strong>
                </p>
              </div>
            )}

            {/* Pilihan aksi: accept / counter / decline */}
            <fieldset disabled={isSubmitting}>
              <legend className="block text-xs font-semibold text-slate-800">
                Keputusan Pembeli (Action)
              </legend>
              <div className="mt-1.5 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                {ACTION_OPTIONS.map((opt) => {
                  const isSelected = action === opt.value;
                  return (
                    <label
                      key={opt.value}
                      className={`flex min-h-11 cursor-pointer flex-col justify-between rounded-lg border p-3 text-xs transition-colors ${
                        isSelected
                          ? "border-emerald-600 bg-emerald-50/90 text-slate-900"
                          : "border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50"
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <input
                          type="radio"
                          name="buyer-action"
                          value={opt.value}
                          checked={isSelected}
                          onChange={() => handleSelectAction(opt.value)}
                          className="h-4 w-4 cursor-pointer text-emerald-700 focus-visible:outline-2 focus-visible:outline-emerald-700"
                        />
                        <span className="font-semibold text-slate-900">
                          {opt.title}
                        </span>
                      </div>
                      <p className="mt-1.5 text-[11px] leading-snug text-slate-600">
                        {opt.description}
                      </p>
                    </label>
                  );
                })}
              </div>
            </fieldset>

            {/* Input agreed_kg & agreed_price_per_kg */}
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="buyer-agreed-kg"
                  className="block text-xs font-semibold text-slate-800"
                >
                  Volume Disepakati (kg)
                </label>
                <input
                  id="buyer-agreed-kg"
                  type="number"
                  min={0}
                  step={10}
                  value={agreedKg}
                  disabled={isSubmitting || action === "decline"}
                  onChange={(event) => {
                    const parsed = Number(event.target.value);
                    setAgreedKg(
                      Number.isFinite(parsed) && parsed >= 0 ? parsed : 0,
                    );
                  }}
                  className="mt-1.5 min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-emerald-700 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500"
                />
              </div>

              <div>
                <label
                  htmlFor="buyer-agreed-price"
                  className="block text-xs font-semibold text-slate-800"
                >
                  Harga Disepakati (Rp / kg)
                </label>
                <input
                  id="buyer-agreed-price"
                  type="number"
                  min={0}
                  step={100}
                  value={agreedPricePerKg}
                  disabled={isSubmitting || action === "decline"}
                  onChange={(event) => {
                    const parsed = Number(event.target.value);
                    setAgreedPricePerKg(
                      Number.isFinite(parsed) && parsed >= 0 ? parsed : 0,
                    );
                  }}
                  className="mt-1.5 min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-emerald-700 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500"
                />
              </div>
            </div>

            {/* Catatan pembeli */}
            <div>
              <label
                htmlFor="buyer-note-input"
                className="block text-xs font-semibold text-slate-800"
              >
                Catatan Pembeli (opsional)
              </label>
              <textarea
                id="buyer-note-input"
                rows={3}
                value={buyerNote}
                disabled={isSubmitting}
                onChange={(event) => setBuyerNote(event.target.value)}
                placeholder="Contoh: Setuju, kirim sebelum jam 09.00 WIB dalam kemasan karung jaring 25 kg."
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-emerald-700 disabled:cursor-not-allowed disabled:bg-slate-100"
              />
            </div>

            {/* Ringkasan nilai kesepakatan */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs">
              <span className="font-medium text-slate-700">
                Estimasi Nilai Transaksi Pembeli:
              </span>
              <strong className="text-sm font-bold text-emerald-800">
                {formatRupiah(subtotalIdr)}
              </strong>
            </div>

            {validationError && (
              <div
                role="alert"
                className="rounded-lg border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-900"
              >
                {validationError}
              </div>
            )}

            {submitResponse && (
              <div
                role="status"
                aria-live="polite"
                className="rounded-lg border border-emerald-300 bg-emerald-50 p-4 text-xs text-emerald-950"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-bold text-emerald-900">
                    Balasan Berhasil Tercatat ({submitResponse.status})
                  </p>
                  {usedMockFallback && (
                    <span className="rounded border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-900">
                      Disimpan via Fallback Mock Lokal
                    </span>
                  )}
                </div>
                <p className="mt-1 text-emerald-900">
                  {submitResponse.message}
                </p>
                <div className="mt-3">
                  <Link
                    href="/"
                    className="inline-flex min-h-9 items-center rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
                  >
                    Buka Approval Gate 2 di Dashboard
                  </Link>
                </div>
              </div>
            )}

            <div className="flex justify-end pt-1">
              <button
                type="submit"
                disabled={isSubmitting}
                className="inline-flex min-h-11 cursor-pointer items-center justify-center rounded-lg bg-emerald-700 px-5 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-800 active:bg-emerald-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600"
              >
                {isSubmitting
                  ? "Mengirim Balasan..."
                  : "Kirim Balasan Pembeli"}
              </button>
            </div>
          </form>
        </main>
      </div>
    </div>
  );
}
