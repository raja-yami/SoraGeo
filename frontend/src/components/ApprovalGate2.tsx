"use client";

import { useMemo, useState } from "react";
import { approveGate2 } from "../lib/api";
import type {
  AgentRunResponse,
  AllocationItem,
  ApproveGate2Request,
  ApproveGate2Response,
  BuyerReplyAction,
  BuyerReplyItem,
  FinalOrder,
  FinalOrderItem,
  Gate2Decision,
  RunStatus,
} from "../types/contract";

export interface ApprovalGate2Props {
  /** Snapshot AgentRunResponse aktif dari GET/POST /api/agent/runs */
  run?: AgentRunResponse | null;
  /** Override opsional bila parent mengirim properti secara granular */
  runId?: string;
  status?: RunStatus;
  allocations?: AllocationItem[];
  buyerReplies?: BuyerReplyItem[];
  finalOrder?: FinalOrder | null;
  /** Handler konfirmasi/pembatalan Gate 2; fallback ke approveGate2() dari lib/api.ts bila tidak disuplai */
  onSubmitDecision?: (
    payload: ApproveGate2Request,
    runId: string,
  ) => Promise<ApproveGate2Response | void> | void;
  /** Sinkronisasi highlight titik pembeli pada MapView */
  onHoverBuyerId?: (buyerId: string | null) => void;
  isLoading?: boolean;
  isSubmitting?: boolean;
  errorMessage?: string | null;
  className?: string;
}

interface ActionMeta {
  label: string;
  codeLabel: BuyerReplyAction;
  badgeClass: string;
  cardBorderClass: string;
}

const ACTION_META: Record<BuyerReplyAction, ActionMeta> = {
  accept: {
    label: "Menerima Penawaran",
    codeLabel: "accept",
    badgeClass: "border-emerald-300 bg-emerald-50 text-emerald-800",
    cardBorderClass: "border-slate-200",
  },
  counter: {
    label: "Negosiasi Ulang",
    codeLabel: "counter",
    badgeClass: "border-amber-300 bg-amber-50 text-amber-900",
    cardBorderClass: "border-amber-200",
  },
  decline: {
    label: "Menolak Penawaran",
    codeLabel: "decline",
    badgeClass: "border-rose-300 bg-rose-50 text-rose-800",
    cardBorderClass: "border-rose-200/80",
  },
};

function formatRupiah(value: number): string {
  return `Rp${value.toLocaleString("id-ID")}`;
}

function formatKg(value: number): string {
  return `${value.toLocaleString("id-ID")} kg`;
}

function formatTimestamp(iso?: string): string | null {
  if (!iso || iso.trim().length === 0) {
    return null;
  }
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return iso;
  }
  return parsed.toLocaleString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

interface SynchronizedOrderSummary {
  orderCode: string;
  lockedAt: string;
  items: FinalOrderItem[];
  totalVolumeKg: number;
  totalValueIdr: number;
  source: "backend" | "derived_from_replies" | "empty";
  hasCounterItems: boolean;
}

/**
 * Menyinkronkan ringkasan draf final_order dengan buyer_replies & allocations.
 * Jika backend sudah mengirim final_order dengan item valid, nilai backend dipakai
 * sambil memastikan total volume & nilai konsisten. Jika final_order belum terisi
 * tetapi sudah ada balasan accept/counter (> 0 kg), ringkasan draf diturunkan secara
 * deterministik agar admin tetap melihat angka pasti sebelum mengunci pesanan.
 */
function buildSynchronizedOrderSummary(
  finalOrder: FinalOrder | null,
  replies: BuyerReplyItem[],
  allocationById: Map<string, AllocationItem>,
): SynchronizedOrderSummary {
  const replyByBuyerId = new Map<string, BuyerReplyItem>();
  for (const reply of replies) {
    replyByBuyerId.set(reply.buyer_id, reply);
  }

  const activeReplies = Array.from(replyByBuyerId.values()).filter(
    (reply) => reply.action !== "decline" && reply.agreed_kg > 0,
  );

  const hasCounterItems = activeReplies.some(
    (reply) => reply.action === "counter",
  );

  if (finalOrder && finalOrder.items.length > 0) {
    const computedVolumeKg = finalOrder.items.reduce(
      (acc, item) => acc + item.agreed_kg,
      0,
    );
    const computedValueIdr = finalOrder.items.reduce(
      (acc, item) => acc + item.agreed_kg * item.agreed_price_per_kg,
      0,
    );

    return {
      orderCode:
        finalOrder.order_code.trim().length > 0
          ? finalOrder.order_code
          : "DRAFT-GATE2",
      lockedAt: finalOrder.locked_at,
      items: finalOrder.items.map((item) => ({
        ...item,
        buyer_name:
          item.buyer_name ||
          allocationById.get(item.buyer_id)?.buyer_name ||
          item.buyer_id,
      })),
      totalVolumeKg:
        finalOrder.total_volume_kg > 0
          ? finalOrder.total_volume_kg
          : computedVolumeKg,
      totalValueIdr:
        finalOrder.total_value_idr > 0
          ? finalOrder.total_value_idr
          : computedValueIdr,
      source: "backend",
      hasCounterItems,
    };
  }

  if (activeReplies.length > 0) {
    const derivedItems: FinalOrderItem[] = activeReplies.map((reply) => ({
      buyer_id: reply.buyer_id,
      buyer_name:
        reply.buyer_name ??
        allocationById.get(reply.buyer_id)?.buyer_name ??
        reply.buyer_id,
      agreed_kg: reply.agreed_kg,
      agreed_price_per_kg: reply.agreed_price_per_kg,
    }));

    const totalVolumeKg = derivedItems.reduce(
      (acc, item) => acc + item.agreed_kg,
      0,
    );
    const totalValueIdr = derivedItems.reduce(
      (acc, item) => acc + item.agreed_kg * item.agreed_price_per_kg,
      0,
    );

    return {
      orderCode:
        finalOrder && finalOrder.order_code.trim().length > 0
          ? finalOrder.order_code
          : "DRAFT-PREVIEW",
      lockedAt: finalOrder?.locked_at ?? "",
      items: derivedItems,
      totalVolumeKg,
      totalValueIdr,
      source: "derived_from_replies",
      hasCounterItems,
    };
  }

  return {
    orderCode: finalOrder?.order_code ?? "",
    lockedAt: finalOrder?.locked_at ?? "",
    items: [],
    totalVolumeKg: 0,
    totalValueIdr: 0,
    source: "empty",
    hasCounterItems: false,
  };
}

// Komponen Approval Gate 2: konfirmasi akhir penguncian pesanan setelah respon pembeli diterima.
export function ApprovalGate2({
  run,
  runId,
  status,
  allocations,
  buyerReplies,
  finalOrder,
  onSubmitDecision,
  onHoverBuyerId,
  isLoading = false,
  isSubmitting = false,
  errorMessage = null,
  className = "",
}: ApprovalGate2Props = {}) {
  const [adminNote, setAdminNote] = useState("");
  const [internalSubmitting, setInternalSubmitting] = useState(false);
  const [internalError, setInternalError] = useState<string | null>(null);
  const [decisionResult, setDecisionResult] =
    useState<ApproveGate2Response | null>(null);

  const effectiveRunId = runId ?? run?.run_id ?? "";
  const activeDecisionResult =
    decisionResult && decisionResult.run_id === effectiveRunId
      ? decisionResult
      : null;
  const effectiveStatus: RunStatus =
    activeDecisionResult?.status ?? status ?? run?.status ?? "waiting_gate_2";
  const effectiveAllocations = useMemo(
    () => allocations ?? run?.allocations ?? [],
    [allocations, run?.allocations],
  );
  const effectiveReplies = useMemo(
    () => buyerReplies ?? run?.buyer_replies ?? [],
    [buyerReplies, run?.buyer_replies],
  );
  const effectiveFinalOrder =
    activeDecisionResult?.final_order !== undefined
      ? activeDecisionResult.final_order
      : finalOrder !== undefined
        ? finalOrder
        : (run?.final_order ?? null);

  const allocationById = useMemo(() => {
    const map = new Map<string, AllocationItem>();
    for (const item of effectiveAllocations) {
      map.set(item.buyer_id, item);
    }
    return map;
  }, [effectiveAllocations]);

  // Deduplikasi per buyer_id dengan mempertahankan urutan kemunculan dan balasan terbaru bila ada update
  const normalizedReplies = useMemo(() => {
    const map = new Map<string, BuyerReplyItem>();
    for (const reply of effectiveReplies) {
      map.set(reply.buyer_id, reply);
    }
    return Array.from(map.values());
  }, [effectiveReplies]);

  const repliedBuyerIds = useMemo(
    () => new Set(normalizedReplies.map((item) => item.buyer_id)),
    [normalizedReplies],
  );

  const pendingAllocations = useMemo(
    () =>
      effectiveAllocations.filter(
        (allocation) => !repliedBuyerIds.has(allocation.buyer_id),
      ),
    [effectiveAllocations, repliedBuyerIds],
  );

  const totalTargetedBuyers =
    effectiveAllocations.length +
    normalizedReplies.filter((reply) => !allocationById.has(reply.buyer_id))
      .length;

  const orderSummary = useMemo(
    () =>
      buildSynchronizedOrderSummary(
        effectiveFinalOrder,
        normalizedReplies,
        allocationById,
      ),
    [effectiveFinalOrder, normalizedReplies, allocationById],
  );

  const busy = isSubmitting || internalSubmitting;
  const activeError = errorMessage ?? internalError;
  const isLocked =
    effectiveStatus === "completed" ||
    orderSummary.lockedAt.trim().length > 0;
  const isCancelled = effectiveStatus === "cancelled";
  const isFinalized = isLocked || isCancelled;
  const canConfirmOrder =
    !busy &&
    !isLoading &&
    !isFinalized &&
    normalizedReplies.length > 0 &&
    orderSummary.items.length > 0 &&
    orderSummary.totalVolumeKg > 0;
  const canCancelOrder = !busy && !isLoading && !isFinalized;

  async function handleDecision(decision: Gate2Decision): Promise<void> {
    if (busy || isFinalized) {
      return;
    }

    const trimmedNote = adminNote.trim();
    const payload: ApproveGate2Request = {
      decision,
      ...(trimmedNote.length > 0 ? { admin_note: trimmedNote } : {}),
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
            "Run ID belum tersedia untuk memproses keputusan Gate 2.",
          );
        }
        const response = await approveGate2(effectiveRunId, payload);
        setDecisionResult(response);
      }
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : "Gagal mengirim keputusan Gate 2 ke server.";
      setInternalError(message);
    } finally {
      setInternalSubmitting(false);
    }
  }

  const replyModeLabel =
    totalTargetedBuyers <= 1 && normalizedReplies.length <= 1
      ? "Alur 1 Pembeli"
      : `Multi-Buyer (${normalizedReplies.length}/${totalTargetedBuyers} merespons)`;

  return (
    <section
      aria-label="Approval Gate 2"
      className={`rounded-xl border border-slate-200 bg-white p-4 text-slate-800 shadow-sm sm:p-5 ${className}`.trim()}
    >
      {/* Header status Gate 2 */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-3.5">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold text-slate-900">
              Approval Gate 2: Konfirmasi Penguncian Pesanan
            </h2>
            <span className="inline-flex items-center rounded-md border border-slate-300 bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
              {replyModeLabel}
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-600">
            Tinjau balasan pembeli dan periksa kesesuaian draf pesanan akhir
            sebelum dikunci permanen.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {isLocked ? (
            <span className="inline-flex items-center rounded-md border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800">
              Pesanan Terkunci
            </span>
          ) : isCancelled ? (
            <span className="inline-flex items-center rounded-md border border-rose-300 bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-800">
              Dibatalkan
            </span>
          ) : normalizedReplies.length === 0 ? (
            <span className="inline-flex items-center rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-900">
              Menunggu Balasan Pembeli
            </span>
          ) : (
            <span className="inline-flex items-center rounded-md border border-blue-300 bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-800">
              Siap Konfirmasi Gate 2
            </span>
          )}
        </div>
      </div>

      {/* State loading */}
      {isLoading && (
        <div
          role="status"
          aria-live="polite"
          className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700"
        >
          Memuat pembaruan balasan pembeli dan draf pesanan...
        </div>
      )}

      {/* Banner error */}
      {activeError && (
        <div
          role="alert"
          className="mt-4 rounded-lg border border-rose-300 bg-rose-50 p-3 text-xs text-rose-900"
        >
          <p className="font-semibold">Keputusan belum dapat diproses</p>
          <p className="mt-0.5">{activeError}</p>
        </div>
      )}

      {/* Bagian 1: Daftar Dinamis Balasan Pembeli (0, 1, atau >=2 balasan) */}
      <div className="mt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-slate-900">
            Respons Pembeli Masuk ({normalizedReplies.length})
          </h3>
          {pendingAllocations.length > 0 && (
            <span className="text-xs font-medium text-amber-800">
              {pendingAllocations.length} pembeli lainnya belum membalas
            </span>
          )}
        </div>

        {normalizedReplies.length === 0 ? (
          <div className="mt-2.5 rounded-lg border border-dashed border-slate-300 bg-slate-50 p-4 text-xs text-slate-700">
            <p className="font-medium text-slate-900">
              Belum ada balasan pembeli yang diterima (0 balasan).
            </p>
            <p className="mt-1 text-slate-600">
              Gate 2 akan menampilkan rincian kesepakatan segera setelah minimal
              1 balasan webhook masuk dari portal pembeli.
            </p>
          </div>
        ) : (
          <ul className="mt-2.5 space-y-2.5" aria-label="Daftar balasan pembeli">
            {normalizedReplies.map((reply) => {
              const matchedAllocation = allocationById.get(reply.buyer_id);
              const buyerDisplayName =
                reply.buyer_name ??
                matchedAllocation?.buyer_name ??
                reply.buyer_id;
              const meta = ACTION_META[reply.action];
              const isDeclined = reply.action === "decline";
              const lineSubtotalIdr = isDeclined
                ? 0
                : reply.agreed_kg * reply.agreed_price_per_kg;
              const formattedTime = formatTimestamp(reply.replied_at);

              const hasVolumeDelta =
                matchedAllocation !== undefined &&
                matchedAllocation.allocated_kg !== reply.agreed_kg;
              const hasPriceDelta =
                matchedAllocation !== undefined &&
                matchedAllocation.offer_price_per_kg !==
                  reply.agreed_price_per_kg;

              return (
                <li
                  key={reply.buyer_id}
                  onMouseEnter={() => onHoverBuyerId?.(reply.buyer_id)}
                  onMouseLeave={() => onHoverBuyerId?.(null)}
                  className={`rounded-lg border bg-white p-3.5 transition-colors hover:bg-slate-50/80 ${meta.cardBorderClass}`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="text-sm font-semibold text-slate-900">
                        {buyerDisplayName}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        ID: {reply.buyer_id}
                        {formattedTime ? ` · Dibalas ${formattedTime}` : ""}
                      </p>
                    </div>

                    <span
                      className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-semibold ${meta.badgeClass}`}
                    >
                      <span>{meta.label}</span>
                      <code className="rounded bg-white/70 px-1 py-0.5 text-[11px] font-mono">
                        {meta.codeLabel}
                      </code>
                    </span>
                  </div>

                  <dl className="mt-3 grid grid-cols-1 gap-2 rounded-md border border-slate-100 bg-slate-50/90 p-2.5 text-xs sm:grid-cols-3">
                    <div>
                      <dt className="text-slate-500">Volume Disepakati</dt>
                      <dd className="mt-0.5 font-semibold text-slate-900">
                        {formatKg(reply.agreed_kg)}
                      </dd>
                      {hasVolumeDelta && matchedAllocation && (
                        <dd className="text-[11px] text-slate-500">
                          Penawaran awal:{" "}
                          {formatKg(matchedAllocation.allocated_kg)}
                        </dd>
                      )}
                    </div>

                    <div>
                      <dt className="text-slate-500">Harga Disepakati</dt>
                      <dd className="mt-0.5 font-semibold text-slate-900">
                        {formatRupiah(reply.agreed_price_per_kg)}/kg
                      </dd>
                      {hasPriceDelta && matchedAllocation && (
                        <dd className="text-[11px] text-slate-500">
                          Penawaran awal:{" "}
                          {formatRupiah(matchedAllocation.offer_price_per_kg)}
                          /kg
                        </dd>
                      )}
                    </div>

                    <div>
                      <dt className="text-slate-500">Subtotal Pembeli</dt>
                      <dd className="mt-0.5 font-semibold text-slate-900">
                        {formatRupiah(lineSubtotalIdr)}
                      </dd>
                    </div>
                  </dl>

                  <div className="mt-2.5 text-xs">
                    <span className="font-medium text-slate-700">
                      Catatan pembeli:{" "}
                    </span>
                    {reply.buyer_note && reply.buyer_note.trim().length > 0 ? (
                      <span className="text-slate-800">{reply.buyer_note}</span>
                    ) : (
                      <span className="italic text-slate-500">
                        Tidak ada catatan tambahan.
                      </span>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {/* Status per pembeli untuk pembeli yang masih menunggu di skenario multi-buyer (atau 0 balasan) */}
        {pendingAllocations.length > 0 && (
          <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
            <p className="text-xs font-semibold text-slate-800">
              Status Pembeli Belum Merespons ({pendingAllocations.length})
            </p>
            <ul
              className="mt-2 space-y-1.5 text-xs"
              aria-label="Daftar pembeli yang belum merespons"
            >
              {pendingAllocations.map((pending) => (
                <li
                  key={pending.buyer_id}
                  onMouseEnter={() => onHoverBuyerId?.(pending.buyer_id)}
                  onMouseLeave={() => onHoverBuyerId?.(null)}
                  className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-200 bg-white px-2.5 py-2"
                >
                  <div>
                    <span className="font-medium text-slate-900">
                      {pending.buyer_name}
                    </span>
                    <span className="ml-2 text-slate-500">
                      (Penawaran: {formatKg(pending.allocated_kg)} @{" "}
                      {formatRupiah(pending.offer_price_per_kg)}/kg)
                    </span>
                  </div>
                  <span className="inline-flex items-center rounded border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-900">
                    Menunggu Balasan
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {/* Bagian 2: Ringkasan Draf Pesanan Akhir (final_order) sebelum tombol konfirmasi */}
      <div className="mt-5 rounded-lg border border-slate-300 bg-slate-50 p-3.5 sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2.5">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Ringkasan {isLocked ? "Pesanan Terkunci" : "Draf Pesanan Akhir"}
            </h3>
            <p className="text-xs text-slate-600">
              {orderSummary.orderCode
                ? `Kode: ${orderSummary.orderCode}`
                : "Kode pesanan diterbitkan saat draf terbentuk"}
              {orderSummary.source === "derived_from_replies"
                ? " · Tersinkron otomatis dari balasan pembeli"
                : ""}
            </p>
          </div>

          {orderSummary.hasCounterItems && !isLocked && (
            <span className="inline-flex items-center rounded border border-amber-300 bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-900">
              Memuat hasil negosiasi (counter)
            </span>
          )}
        </div>

        {orderSummary.items.length === 0 ? (
          <p className="mt-3 text-xs text-slate-600">
            {normalizedReplies.length === 0
              ? "Draf pesanan belum tersedia karena belum ada balasan pembeli yang masuk."
              : "Tidak ada item aktif yang dapat dikunci (seluruh balasan menolak penawaran atau volume 0 kg)."}
          </p>
        ) : (
          <>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[420px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-600">
                    <th className="py-1.5 pr-3 font-semibold">Pembeli</th>
                    <th className="py-1.5 px-3 text-right font-semibold">
                      Volume
                    </th>
                    <th className="py-1.5 px-3 text-right font-semibold">
                      Harga / kg
                    </th>
                    <th className="py-1.5 pl-3 text-right font-semibold">
                      Nilai Item
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/80">
                  {orderSummary.items.map((item) => (
                    <tr key={item.buyer_id} className="text-slate-800">
                      <td className="py-2 pr-3 font-medium text-slate-900">
                        {item.buyer_name}
                      </td>
                      <td className="py-2 px-3 text-right">
                        {formatKg(item.agreed_kg)}
                      </td>
                      <td className="py-2 px-3 text-right">
                        {formatRupiah(item.agreed_price_per_kg)}
                      </td>
                      <td className="py-2 pl-3 text-right font-semibold text-slate-900">
                        {formatRupiah(
                          item.agreed_kg * item.agreed_price_per_kg,
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-slate-300 pt-3">
              <div>
                <p className="text-xs text-slate-600">Total Volume Dikunci</p>
                <p className="text-sm font-bold text-slate-900">
                  {formatKg(orderSummary.totalVolumeKg)}
                  {run?.forecast?.volume_kg ? (
                    <span className="ml-1.5 text-xs font-normal text-slate-600">
                      (estimasi panen {formatKg(run.forecast.volume_kg)})
                    </span>
                  ) : null}
                </p>
              </div>

              <div className="text-left sm:text-right">
                <p className="text-xs text-slate-600">Total Nilai Pesanan</p>
                <p className="text-base font-bold text-emerald-800">
                  {formatRupiah(orderSummary.totalValueIdr)}
                </p>
              </div>
            </div>

            {isLocked && orderSummary.lockedAt && (
              <p className="mt-2 text-[11px] text-emerald-800">
                Dikunci pada:{" "}
                {formatTimestamp(orderSummary.lockedAt) ??
                  orderSummary.lockedAt}
              </p>
            )}
          </>
        )}
      </div>

      {/* Bagian 3: Input catatan admin & tombol aksi konfirmasi penguncian pesanan */}
      {!isFinalized && (
        <div className="mt-4 space-y-3">
          <div>
            <label
              htmlFor="gate2-admin-note"
              className="block text-xs font-medium text-slate-800"
            >
              Catatan Admin Penguncian Pesanan (opsional)
            </label>
            <input
              id="gate2-admin-note"
              type="text"
              value={adminNote}
              onChange={(event) => setAdminNote(event.target.value)}
              disabled={busy || isLoading}
              placeholder="Contoh: Siap kirim pagi tanggal 29 Desember dari Klampok."
              className="mt-1 min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:bg-slate-100"
            />
          </div>

          <div className="flex flex-col-reverse gap-2.5 sm:flex-row sm:items-center sm:justify-end">
            <button
              type="button"
              onClick={() => void handleDecision("cancel")}
              disabled={!canCancelOrder}
              className="min-h-11 cursor-pointer rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100 active:bg-slate-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-600 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Batalkan Pesanan
            </button>

            <button
              type="button"
              onClick={() => void handleDecision("confirm_order")}
              disabled={!canConfirmOrder}
              className="min-h-11 cursor-pointer rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-800 active:bg-emerald-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600"
            >
              {busy
                ? "Memproses Keputusan..."
                : "Konfirmasi & Kunci Pesanan"}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
