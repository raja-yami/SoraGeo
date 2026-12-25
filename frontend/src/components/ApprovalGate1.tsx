"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { approveGate1 } from "../lib/api";
import type {
  AgentRunResponse,
  AllocationItem,
  ApproveGate1Request,
  ApproveGate1Response,
  BuyerType,
  EditedAllocation,
  ForecastData,
  Gate1Decision,
  RunStatus,
  UncertaintyAlert,
} from "../types/contract";

export interface ApprovalGate1Props {
  /** Snapshot AgentRunResponse aktif dari POST/GET /api/agent/runs */
  run?: AgentRunResponse | null;
  runId?: string;
  status?: RunStatus;
  forecast?: ForecastData | null;
  allocations?: AllocationItem[];
  uncertaintyAlert?: UncertaintyAlert | null;
  /** ID pembeli yang sedang aktif/di-highlight dari peta atau tabel */
  activeBuyerId?: string | null;
  /** Sinkronisasi hover/klik baris pembeli ke MapView (highlightedBuyerIds) */
  onHoverBuyerId?: (buyerId: string | null) => void;
  /** Fokuskan peta ke petak forecast saat kode petak diklik */
  onSelectPlotCode?: (plotCode: string) => void;
  /** Handler keputusan Gate 1; fallback ke approveGate1() bila tidak disuplai */
  onSubmitDecision?: (
    payload: ApproveGate1Request,
    runId: string,
  ) => Promise<ApproveGate1Response | void> | void;
  isLoading?: boolean;
  isSubmitting?: boolean;
  errorMessage?: string | null;
  className?: string;
}

interface EditableRowValues {
  allocated_kg: number;
  offer_price_per_kg: number;
}

const BUYER_TYPE_LABELS: Record<BuyerType, string> = {
  restoran: "Restoran",
  katering: "Katering",
  warung: "Warung",
  pasar: "Pasar",
};

function formatRupiah(value: number): string {
  return `Rp${Math.round(value).toLocaleString("id-ID")}`;
}

function formatKg(value: number): string {
  return `${value.toLocaleString("id-ID")} kg`;
}

function formatHarvestDate(isoDate: string): string {
  const parsed = new Date(`${isoDate}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) {
    return isoDate;
  }
  return parsed.toLocaleDateString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function computeRowNetMargin(
  original: AllocationItem,
  edited: EditableRowValues,
): number {
  if (
    edited.allocated_kg === original.allocated_kg &&
    edited.offer_price_per_kg === original.offer_price_per_kg
  ) {
    return original.est_net_margin;
  }
  if (edited.allocated_kg <= 0) {
    return 0;
  }
  return edited.allocated_kg * edited.offer_price_per_kg - original.est_logistics_cost;
}

// Komponen Approval Gate 1: review & edit estimasi/alokasi sebelum penawaran dikirim ke pembeli.
export function ApprovalGate1({
  run,
  runId,
  status,
  forecast,
  allocations,
  uncertaintyAlert,
  activeBuyerId = null,
  onHoverBuyerId,
  onSelectPlotCode,
  onSubmitDecision,
  isLoading = false,
  isSubmitting = false,
  errorMessage = null,
  className = "",
}: ApprovalGate1Props = {}) {
  const effectiveRunId = runId ?? run?.run_id ?? "";
  const effectiveForecast =
    forecast !== undefined ? forecast : (run?.forecast ?? null);
  const effectiveAllocations = useMemo(
    () => allocations ?? run?.allocations ?? [],
    [allocations, run?.allocations],
  );
  const effectiveAlert =
    uncertaintyAlert !== undefined
      ? uncertaintyAlert
      : (run?.uncertainty_alert ?? null);

  const [editedMap, setEditedMap] = useState<Record<string, EditableRowValues>>(
    {},
  );
  const [adminNote, setAdminNote] = useState("");
  const [pinnedBuyerId, setPinnedBuyerId] = useState<string | null>(null);
  const [checkedItems, setCheckedItems] = useState<Record<number, boolean>>({});
  const [internalSubmitting, setInternalSubmitting] = useState(false);
  const [internalError, setInternalError] = useState<string | null>(null);
  const [decisionResult, setDecisionResult] =
    useState<ApproveGate1Response | null>(null);

  // Sinkronkan ulang state form lokal saat runId atau daftar alokasi awal berubah
  useEffect(() => {
    const initial: Record<string, EditableRowValues> = {};
    for (const item of effectiveAllocations) {
      initial[item.buyer_id] = {
        allocated_kg: item.allocated_kg,
        offer_price_per_kg: item.offer_price_per_kg,
      };
    }
    setEditedMap(initial);
    setAdminNote("");
    setPinnedBuyerId(null);
    setCheckedItems({});
    setInternalError(null);
    setDecisionResult(null);
  }, [effectiveRunId, effectiveAllocations]);

  const activeDecisionResult =
    decisionResult && decisionResult.run_id === effectiveRunId
      ? decisionResult
      : null;

  const effectiveStatus: RunStatus =
    activeDecisionResult?.status ?? status ?? run?.status ?? "waiting_gate_1";

  const isRejectedUncertainty = effectiveStatus === "rejected_uncertainty";
  const isWaitingBuyer = effectiveStatus === "waiting_buyer";
  const isCancelled = effectiveStatus === "cancelled";
  const isFinalized = isWaitingBuyer || isCancelled;
  const busy = isSubmitting || internalSubmitting;
  const activeError = errorMessage ?? internalError;

  const rowsWithComputed = useMemo(() => {
    return effectiveAllocations.map((item) => {
      const edited = editedMap[item.buyer_id] ?? {
        allocated_kg: item.allocated_kg,
        offer_price_per_kg: item.offer_price_per_kg,
      };
      const netMargin = computeRowNetMargin(item, edited);
      const isModified =
        edited.allocated_kg !== item.allocated_kg ||
        edited.offer_price_per_kg !== item.offer_price_per_kg;
      return {
        original: item,
        edited,
        netMargin,
        isModified,
      };
    });
  }, [effectiveAllocations, editedMap]);

  const totals = useMemo(() => {
    return rowsWithComputed.reduce(
      (acc, row) => {
        acc.allocatedKg += row.edited.allocated_kg;
        acc.logisticsCost +=
          row.edited.allocated_kg > 0 ? row.original.est_logistics_cost : 0;
        acc.netMargin += row.netMargin;
        if (row.isModified) {
          acc.hasModifications = true;
        }
        return acc;
      },
      {
        allocatedKg: 0,
        logisticsCost: 0,
        netMargin: 0,
        hasModifications: false,
      },
    );
  }, [rowsWithComputed]);

  const exceedsForecastVolume =
    effectiveForecast !== null &&
    totals.allocatedKg > effectiveForecast.volume_kg;

  function updateRowField(
    buyerId: string,
    field: keyof EditableRowValues,
    rawValue: string,
  ): void {
    const parsed = Number(rawValue);
    const safeNumber =
      Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed) : 0;
    setEditedMap((prev) => {
      const fallbackAllocation = effectiveAllocations.find(
        (item) => item.buyer_id === buyerId,
      );
      const existing = prev[buyerId] ?? {
        allocated_kg: fallbackAllocation?.allocated_kg ?? 0,
        offer_price_per_kg: fallbackAllocation?.offer_price_per_kg ?? 0,
      };
      return {
        ...prev,
        [buyerId]: {
          ...existing,
          [field]: safeNumber,
        },
      };
    });
  }

  function resetEdits(): void {
    const resetState: Record<string, EditableRowValues> = {};
    for (const item of effectiveAllocations) {
      resetState[item.buyer_id] = {
        allocated_kg: item.allocated_kg,
        offer_price_per_kg: item.offer_price_per_kg,
      };
    }
    setEditedMap(resetState);
  }

  function handleTogglePinBuyer(buyerId: string): void {
    setPinnedBuyerId((prev) => {
      const next = prev === buyerId ? null : buyerId;
      onHoverBuyerId?.(next);
      return next;
    });
  }

  async function handleDecision(decision: Gate1Decision): Promise<void> {
    if (busy || isFinalized || isRejectedUncertainty) {
      return;
    }

    const editedAllocations: EditedAllocation[] = rowsWithComputed.map(
      (row) => ({
        buyer_id: row.original.buyer_id,
        allocated_kg: row.edited.allocated_kg,
        offer_price_per_kg: row.edited.offer_price_per_kg,
      }),
    );

    if (
      decision === "approve" &&
      editedAllocations.every((item) => item.allocated_kg <= 0)
    ) {
      setInternalError(
        "Minimal satu pembeli harus memiliki alokasi volume lebih dari 0 kg sebelum penawaran dikirim.",
      );
      return;
    }

    const trimmedNote = adminNote.trim();
    const payload: ApproveGate1Request = {
      decision,
      ...(trimmedNote.length > 0 ? { admin_note: trimmedNote } : {}),
      ...(decision === "approve"
        ? { edited_allocations: editedAllocations }
        : {}),
    };

    setInternalError(null);
    setInternalSubmitting(true);

    try {
      if (onSubmitDecision) {
        const result = await onSubmitDecision(payload, effectiveRunId);
        if (result) {
          setDecisionResult(result);
        }
      } else {
        if (!effectiveRunId) {
          throw new Error(
            "Run ID belum tersedia untuk memproses keputusan Gate 1.",
          );
        }
        const response = await approveGate1(effectiveRunId, payload);
        setDecisionResult(response);
      }
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : "Gagal mengirim keputusan Gate 1 ke server.";
      setInternalError(message);
    } finally {
      setInternalSubmitting(false);
    }
  }

  const completedChecklistCount = Object.values(checkedItems).filter(
    Boolean,
  ).length;
  const totalChecklistCount = effectiveAlert?.checklist.length ?? 0;

  return (
    <section
      aria-label="Approval Gate 1"
      className={`rounded-xl border border-slate-200 bg-white p-4 text-slate-800 shadow-sm sm:p-5 ${className}`.trim()}
    >
      {/* Header status Gate 1 / Guardrail */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-3.5">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            {isRejectedUncertainty
              ? "Guardrail Ketidakpastian Panen: Penawaran Diblokir"
              : "Approval Gate 1: Review Forecast & Alokasi Penawaran"}
          </h2>
          <p className="mt-1 text-xs text-slate-600">
            {isRejectedUncertainty
              ? "Interval ketidakpastian NDVI melewati ambang aman. Selesaikan verifikasi lapangan sebelum membuka penawaran."
              : "Periksa estimasi panen dan sesuaikan volume atau harga tawar sebelum dikirim ke pembeli."}
          </p>
        </div>

        <div>
          {isRejectedUncertainty ? (
            <span className="inline-flex items-center rounded-md border border-rose-300 bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-800">
              Ditolak Guardrail
            </span>
          ) : isWaitingBuyer ? (
            <span className="inline-flex items-center rounded-md border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800">
              Penawaran Terkirim
            </span>
          ) : isCancelled ? (
            <span className="inline-flex items-center rounded-md border border-slate-300 bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700">
              Dibatalkan Admin
            </span>
          ) : (
            <span className="inline-flex items-center rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-900">
              Menunggu Gate 1
            </span>
          )}
        </div>
      </div>

      {isLoading && (
        <div
          role="status"
          aria-live="polite"
          className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700"
        >
          Memuat estimasi panen dan rekomendasi alokasi...
        </div>
      )}

      {activeError && (
        <div
          role="alert"
          className="mt-4 rounded-lg border border-rose-300 bg-rose-50 p-3 text-xs text-rose-900"
        >
          <p className="font-semibold">Keputusan Gate 1 belum dapat diproses</p>
          <p className="mt-0.5">{activeError}</p>
        </div>
      )}

      {/* Bagian 1: Ringkasan Forecast Panen */}
      {effectiveForecast ? (
        <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50/90 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                Ringkasan Forecast Kuantitatif
              </h3>
              {onSelectPlotCode ? (
                <button
                  type="button"
                  onClick={() => onSelectPlotCode(effectiveForecast.plot_code)}
                  className="cursor-pointer rounded border border-slate-300 bg-white px-2 py-0.5 font-mono text-xs font-semibold text-slate-900 transition-colors hover:border-emerald-600 hover:text-emerald-800 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-emerald-700"
                >
                  {effectiveForecast.plot_code}
                </button>
              ) : (
                <code className="rounded border border-slate-300 bg-white px-2 py-0.5 font-mono text-xs font-semibold text-slate-900">
                  {effectiveForecast.plot_code}
                </code>
              )}
              <span className="text-xs font-medium text-slate-700">
                {effectiveForecast.plot_name}
              </span>
            </div>

            <span
              className={`inline-flex items-center rounded px-2 py-0.5 text-[11px] font-semibold ${
                effectiveForecast.is_reliable
                  ? "bg-emerald-100 text-emerald-800"
                  : "bg-rose-100 text-rose-800"
              }`}
            >
              {effectiveForecast.is_reliable
                ? "Prediksi Andal (Lolos Ambang)"
                : "Ketidakpastian Tinggi (Tidak Andal)"}
            </span>
          </div>

          <dl className="mt-3 grid grid-cols-2 gap-3 text-xs sm:grid-cols-3 lg:grid-cols-5">
            <div className="rounded-md border border-slate-200/90 bg-white p-2.5">
              <dt className="text-slate-500">Tanggal Panen</dt>
              <dd className="mt-0.5 text-sm font-bold text-slate-900">
                {formatHarvestDate(effectiveForecast.harvest_date)}
              </dd>
              <dd className="text-[11px] text-slate-500">
                {effectiveForecast.harvest_date}
              </dd>
            </div>

            <div className="rounded-md border border-slate-200/90 bg-white p-2.5">
              <dt className="text-slate-500">Jendela Panen</dt>
              <dd
                className={`mt-0.5 text-sm font-bold ${
                  effectiveForecast.is_reliable
                    ? "text-slate-900"
                    : "text-rose-700"
                }`}
              >
                &plusmn;{effectiveForecast.harvest_window_days.toFixed(1)} hari
              </dd>
              <dd className="text-[11px] text-slate-500">Ambang aman &le; 3.0 hari</dd>
            </div>

            <div className="rounded-md border border-slate-200/90 bg-white p-2.5">
              <dt className="text-slate-500">Estimasi Volume</dt>
              <dd className="mt-0.5 text-sm font-bold text-slate-900">
                {formatKg(effectiveForecast.volume_kg)}
              </dd>
              <dd className="text-[11px] text-slate-500">
                Komoditas: {effectiveForecast.commodity}
              </dd>
            </div>

            <div className="rounded-md border border-slate-200/90 bg-white p-2.5">
              <dt className="text-slate-500">Interval Kepercayaan (CI 95%)</dt>
              <dd className="mt-0.5 text-sm font-bold text-slate-900">
                {effectiveForecast.volume_ci_low_kg.toLocaleString("id-ID")} &ndash;{" "}
                {effectiveForecast.volume_ci_high_kg.toLocaleString("id-ID")} kg
              </dd>
              <dd className="text-[11px] text-slate-500">
                Rentang &plusmn;
                {Math.round(
                  (effectiveForecast.volume_ci_high_kg -
                    effectiveForecast.volume_ci_low_kg) /
                    2,
                ).toLocaleString("id-ID")}{" "}
                kg
              </dd>
            </div>

            <div className="rounded-md border border-slate-200/90 bg-white p-2.5">
              <dt className="text-slate-500">Skor Ketidakpastian</dt>
              <dd
                className={`mt-0.5 text-sm font-bold ${
                  effectiveForecast.is_reliable
                    ? "text-emerald-800"
                    : "text-rose-700"
                }`}
              >
                {effectiveForecast.uncertainty_score.toFixed(2)} (
                {Math.round(effectiveForecast.uncertainty_score * 100)}%)
              </dd>
              <dd className="text-[11px] text-slate-500">
                {effectiveForecast.is_reliable ? "Risiko rendah" : "Derau tinggi"}
              </dd>
            </div>
          </dl>
        </div>
      ) : (
        <div className="mt-4 rounded-lg border border-dashed border-slate-300 bg-slate-50 p-4 text-xs text-slate-600">
          Data forecast belum tersedia untuk sesi run ini.
        </div>
      )}

      {/* Bagian 2A: Mode Guardrail Ketidakpastian (tanpa tombol kirim penawaran) */}
      {isRejectedUncertainty && (
        <div
          role="alert"
          className="mt-4 rounded-xl border border-rose-300 bg-rose-50/80 p-4 text-rose-950"
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <p className="text-sm font-bold text-rose-900">
                Peringatan Guardrail: Pengiriman Penawaran Dinonaktifkan Otomatis
              </p>
              <p className="mt-1 text-xs leading-relaxed text-rose-900">
                {effectiveAlert?.reason ??
                  "Lebar interval ketidakpastian melebihi batas aman koperasi sehingga agen menghentikan pembuatan penawaran."}
              </p>
            </div>

            {effectiveAlert?.ticket_code && (
              <div className="rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-right">
                <p className="text-[10px] font-semibold uppercase tracking-wide text-rose-700">
                  Kode Tiket Lapangan
                </p>
                <code className="font-mono text-xs font-bold text-rose-950">
                  {effectiveAlert.ticket_code}
                </code>
              </div>
            )}
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-rose-200/90 pt-3 text-xs">
            <span className="font-semibold text-rose-900">
              Tindakan Wajib:{" "}
              <code className="rounded bg-white px-1.5 py-0.5 font-mono text-[11px] text-rose-900">
                {effectiveAlert?.action_required ?? "field_verification"}
              </code>
            </span>
            {totalChecklistCount > 0 && (
              <span className="font-medium text-rose-800">
                Progres Checklist: {completedChecklistCount}/{totalChecklistCount}{" "}
                selesai
              </span>
            )}
          </div>

          {effectiveAlert && effectiveAlert.checklist.length > 0 && (
            <ul
              aria-label="Checklist verifikasi lapangan"
              className="mt-2.5 space-y-2"
            >
              {effectiveAlert.checklist.map((item, idx) => {
                const checkboxId = `field-verify-check-${idx}`;
                const isDone = Boolean(checkedItems[idx]);
                return (
                  <li
                    key={checkboxId}
                    className="rounded-lg border border-rose-200 bg-white px-3 py-2.5"
                  >
                    <label
                      htmlFor={checkboxId}
                      className="flex cursor-pointer items-start gap-2.5 text-xs text-slate-800"
                    >
                      <input
                        id={checkboxId}
                        type="checkbox"
                        checked={isDone}
                        onChange={(event) =>
                          setCheckedItems((prev) => ({
                            ...prev,
                            [idx]: event.target.checked,
                          }))
                        }
                        className="mt-0.5 h-4 w-4 cursor-pointer rounded border-slate-300 text-rose-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-700"
                      />
                      <span
                        className={
                          isDone ? "line-through text-slate-500" : "font-medium"
                        }
                      >
                        {item}
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      {/* Bagian 2B: Mode Gate 1 Normal — Tabel Alokasi Pembeli & Keputusan Admin */}
      {!isRejectedUncertainty && (
        <>
          <div className="mt-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Tabel Alokasi & Penawaran Pembeli ({rowsWithComputed.length})
                </h3>
                <p className="text-xs text-slate-600">
                  Arahkan kursor atau klik nama pembeli untuk menyorot lokasi di
                  peta. Edit volume atau harga bila diperlukan.
                </p>
              </div>

              {totals.hasModifications && !isFinalized && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={resetEdits}
                  className="min-h-8 cursor-pointer rounded-md border border-slate-300 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-slate-600 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Reset ke Rekomendasi Agen
                </button>
              )}
            </div>

            {rowsWithComputed.length === 0 ? (
              <div className="mt-3 rounded-lg border border-dashed border-slate-300 bg-slate-50 p-4 text-xs text-slate-600">
                Belum ada alokasi pembeli untuk ditampilkan pada run ini.
              </div>
            ) : (
              <div className="mt-3 overflow-x-auto rounded-lg border border-slate-200">
                <table className="w-full min-w-[640px] border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                      <th className="px-3 py-2.5 font-semibold">Pembeli</th>
                      <th className="px-3 py-2.5 text-right font-semibold">
                        Jarak & Ongkir
                      </th>
                      <th className="px-3 py-2.5 text-right font-semibold">
                        Alokasi (kg)
                      </th>
                      <th className="px-3 py-2.5 text-right font-semibold">
                        Harga Tawar (Rp/kg)
                      </th>
                      <th className="px-3 py-2.5 text-right font-semibold">
                        Est. Margin Bersih
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {rowsWithComputed.map((row) => {
                      const { original, edited, netMargin, isModified } = row;
                      const isPinned = pinnedBuyerId === original.buyer_id;
                      const isHighlighted =
                        isPinned || activeBuyerId === original.buyer_id;

                      return (
                        <tr
                          key={original.buyer_id}
                          onMouseEnter={() =>
                            onHoverBuyerId?.(original.buyer_id)
                          }
                          onMouseLeave={() =>
                            onHoverBuyerId?.(pinnedBuyerId)
                          }
                          className={`transition-colors ${
                            isHighlighted
                              ? "bg-sky-50/90"
                              : "bg-white hover:bg-slate-50/90"
                          }`}
                        >
                          <td className="px-3 py-2.5 align-middle">
                            <button
                              type="button"
                              aria-pressed={isPinned}
                              onClick={() =>
                                handleTogglePinBuyer(original.buyer_id)
                              }
                              className="cursor-pointer text-left focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-600"
                            >
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-semibold text-slate-900">
                                  {original.buyer_name}
                                </span>
                                {isPinned && (
                                  <span className="rounded bg-sky-700 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                                    Disorot Peta
                                  </span>
                                )}
                              </div>
                              <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-slate-500">
                                <span className="rounded border border-slate-200 bg-slate-100 px-1.5 py-0.5 font-medium text-slate-700">
                                  {BUYER_TYPE_LABELS[original.buyer_type]}
                                </span>
                                {isModified && (
                                  <span className="font-medium text-amber-800">
                                    Diedit admin
                                  </span>
                                )}
                              </div>
                            </button>
                          </td>

                          <td className="px-3 py-2.5 text-right align-middle">
                            <p className="font-semibold text-slate-800">
                              {original.distance_km.toFixed(1)} km
                            </p>
                            <p className="text-[11px] text-slate-500">
                              Ongkir {formatRupiah(original.est_logistics_cost)}
                            </p>
                          </td>

                          <td className="px-3 py-2.5 text-right align-middle">
                            <label
                              htmlFor={`alloc-kg-${original.buyer_id}`}
                              className="sr-only"
                            >
                              Alokasi kg untuk {original.buyer_name}
                            </label>
                            <input
                              id={`alloc-kg-${original.buyer_id}`}
                              type="number"
                              min={0}
                              step={10}
                              value={edited.allocated_kg}
                              disabled={busy || isLoading || isFinalized}
                              onFocus={() =>
                                onHoverBuyerId?.(original.buyer_id)
                              }
                              onChange={(event) =>
                                updateRowField(
                                  original.buyer_id,
                                  "allocated_kg",
                                  event.target.value,
                                )
                              }
                              className="min-h-10 w-24 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-right text-xs font-semibold text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-emerald-700 disabled:cursor-not-allowed disabled:bg-slate-100"
                            />
                          </td>

                          <td className="px-3 py-2.5 text-right align-middle">
                            <label
                              htmlFor={`offer-price-${original.buyer_id}`}
                              className="sr-only"
                            >
                              Harga penawaran per kg untuk {original.buyer_name}
                            </label>
                            <input
                              id={`offer-price-${original.buyer_id}`}
                              type="number"
                              min={0}
                              step={100}
                              value={edited.offer_price_per_kg}
                              disabled={busy || isLoading || isFinalized}
                              onFocus={() =>
                                onHoverBuyerId?.(original.buyer_id)
                              }
                              onChange={(event) =>
                                updateRowField(
                                  original.buyer_id,
                                  "offer_price_per_kg",
                                  event.target.value,
                                )
                              }
                              className="min-h-10 w-28 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-right text-xs font-semibold text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-emerald-700 disabled:cursor-not-allowed disabled:bg-slate-100"
                            />
                          </td>

                          <td className="px-3 py-2.5 text-right align-middle">
                            <p
                              className={`font-bold ${
                                netMargin >= 0
                                  ? "text-emerald-800"
                                  : "text-rose-700"
                              }`}
                            >
                              {formatRupiah(netMargin)}
                            </p>
                            {isModified && (
                              <p className="text-[11px] text-slate-500">
                                Awal: {formatRupiah(original.est_net_margin)}
                              </p>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="border-t border-slate-300 bg-slate-50 font-semibold text-slate-900">
                      <td className="px-3 py-2.5">Total Ringkasan Penawaran</td>
                      <td className="px-3 py-2.5 text-right text-slate-700">
                        Ongkir {formatRupiah(totals.logisticsCost)}
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <span
                          className={
                            exceedsForecastVolume ? "text-amber-800" : ""
                          }
                        >
                          {formatKg(totals.allocatedKg)}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-right text-slate-500">
                        {rowsWithComputed.length} pembeli
                      </td>
                      <td className="px-3 py-2.5 text-right text-sm font-bold text-emerald-800">
                        {formatRupiah(totals.netMargin)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}

            {exceedsForecastVolume && effectiveForecast && (
              <p
                role="status"
                className="mt-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-900"
              >
                Catatan: Total alokasi ({formatKg(totals.allocatedKg)}) melebihi
                estimasi tengah volume panen (
                {formatKg(effectiveForecast.volume_kg)}). Pastikan cadangan
                petak mencukupi.
              </p>
            )}
          </div>

          {/* Konfirmasi setelah penawaran terkirim (waiting_buyer) */}
          {isWaitingBuyer && (
            <div
              role="status"
              className="mt-4 rounded-lg border border-emerald-300 bg-emerald-50 p-3.5 text-xs text-emerald-950"
            >
              <p className="font-semibold text-emerald-900">
                Penawaran Gate 1 telah dikirim ke{" "}
                {activeDecisionResult?.offers_dispatched ??
                  rowsWithComputed.filter((r) => r.edited.allocated_kg > 0)
                    .length}{" "}
                pembeli.
              </p>
              <p className="mt-1 text-emerald-800">
                Menunggu respons pembeli melalui webhook atau Portal Respon
                Pembeli.
              </p>
              {effectiveRunId && (
                <div className="mt-2.5">
                  <Link
                    href={
                      activeDecisionResult?.buyer_portal_url ??
                      `/buyer-reply/${effectiveRunId}`
                    }
                    className="inline-flex min-h-9 items-center rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
                  >
                    Buka Portal Respon Pembeli (/buyer-reply/
                    {effectiveRunId.slice(0, 8)})
                  </Link>
                </div>
              )}
            </div>
          )}

          {/* Input catatan admin & tombol aksi Gate 1 */}
          {!isFinalized && (
            <div className="mt-4 space-y-3">
              <div>
                <label
                  htmlFor="gate1-admin-note"
                  className="block text-xs font-medium text-slate-800"
                >
                  Catatan Admin Gate 1 (opsional)
                </label>
                <input
                  id="gate1-admin-note"
                  type="text"
                  value={adminNote}
                  onChange={(event) => setAdminNote(event.target.value)}
                  disabled={busy || isLoading}
                  placeholder="Contoh: Prioritaskan Katering Bahari, naikkan harga RM Brebes Rp500/kg."
                  className="mt-1 min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-emerald-700 disabled:cursor-not-allowed disabled:bg-slate-100"
                />
              </div>

              <div className="flex flex-col-reverse gap-2.5 sm:flex-row sm:items-center sm:justify-end">
                <button
                  type="button"
                  disabled={busy || isLoading}
                  onClick={() => void handleDecision("reject")}
                  className="min-h-11 cursor-pointer rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100 active:bg-slate-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-600 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Tolak
                </button>

                <button
                  type="button"
                  disabled={busy || isLoading || rowsWithComputed.length === 0}
                  onClick={() => void handleDecision("approve")}
                  className="min-h-11 cursor-pointer rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-800 active:bg-emerald-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600"
                >
                  {busy
                    ? "Mengirim Penawaran..."
                    : "Setujui & Kirim Penawaran"}
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
