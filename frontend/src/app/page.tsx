"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { AgentInput } from "../components/AgentInput";
import { ApprovalGate1 } from "../components/ApprovalGate1";
import { ApprovalGate2 } from "../components/ApprovalGate2";
import { MapView } from "../components/MapView";
import { TraceLogPanel } from "../components/TraceLogPanel";
import {
  approveGate1,
  approveGate2,
  createRun,
  getBuyers,
  getMarketPrices,
  getPlots,
  getRun,
} from "../lib/api";
import {
  DEFAULT_MAP_CENTER,
  DEFAULT_MAP_ZOOM,
  mockApproveGate2Response,
  mockBuyersGeoJson,
  mockMarketPrice,
  mockPlotsGeoJson,
  mockRunGate1,
  mockRunGate2,
  mockRunGate2SingleBuyer,
  mockRunRejectedUncertainty,
} from "../lib/mockData";
import type {
  AgentRunResponse,
  ApproveGate1Request,
  ApproveGate1Response,
  ApproveGate2Request,
  ApproveGate2Response,
  BuyerFeatureCollection,
  CreateAgentRunRequest,
  FinalOrder,
  MarketPriceResponse,
  PlotFeatureCollection,
  RunStatus,
} from "../types/contract";

type ScenarioKey =
  | "gate1"
  | "rejected_uncertainty"
  | "gate2_single"
  | "gate2_multi";

interface MockScenarioOption {
  key: ScenarioKey;
  label: string;
  shortBadge: string;
  run: AgentRunResponse;
}

const MOCK_SCENARIOS: MockScenarioOption[] = [
  {
    key: "gate1",
    label: "mockRunGate1 (BRB-WNS-01)",
    shortBadge: "waiting_gate_1",
    run: mockRunGate1,
  },
  {
    key: "rejected_uncertainty",
    label: "mockRunRejectedUncertainty (BRB-BLK-11)",
    shortBadge: "rejected_uncertainty",
    run: mockRunRejectedUncertainty,
  },
  {
    key: "gate2_single",
    label: "mockRunGate2SingleBuyer (1 Pembeli)",
    shortBadge: "waiting_gate_2",
    run: mockRunGate2SingleBuyer,
  },
  {
    key: "gate2_multi",
    label: "mockRunGate2 (Multi-Buyer)",
    shortBadge: "waiting_gate_2",
    run: mockRunGate2,
  },
];

const RUN_STATUS_META: Record<
  RunStatus,
  { label: string; badgeClass: string }
> = {
  running: {
    label: "Agen Berjalan",
    badgeClass: "border-blue-300 bg-blue-50 text-blue-800",
  },
  waiting_gate_1: {
    label: "Menunggu Gate 1",
    badgeClass: "border-amber-300 bg-amber-50 text-amber-900",
  },
  rejected_uncertainty: {
    label: "Diblokir Guardrail",
    badgeClass: "border-rose-300 bg-rose-50 text-rose-800",
  },
  waiting_buyer: {
    label: "Menunggu Pembeli",
    badgeClass: "border-indigo-300 bg-indigo-50 text-indigo-800",
  },
  waiting_gate_2: {
    label: "Menunggu Gate 2",
    badgeClass: "border-sky-300 bg-sky-50 text-sky-900",
  },
  completed: {
    label: "Pesanan Terkunci",
    badgeClass: "border-emerald-300 bg-emerald-50 text-emerald-800",
  },
  cancelled: {
    label: "Dibatalkan",
    badgeClass: "border-slate-300 bg-slate-100 text-slate-700",
  },
};

function getSessionRunKey(runId: string): string {
  return `sora_mock_run_${runId}`;
}

function saveRunSnapshotToSession(run: AgentRunResponse): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.sessionStorage.setItem(
      getSessionRunKey(run.run_id),
      JSON.stringify(run),
    );
    window.sessionStorage.setItem("sora_last_active_run_id", run.run_id);
  } catch {
    // Abaikan jika sessionStorage tidak tersedia pada mode privat ketat
  }
}

function readLatestSessionRun(): AgentRunResponse | null {
  if (typeof window === "undefined") {
    return null;
  }
  try {
    const lastId = window.sessionStorage.getItem("sora_last_active_run_id");
    if (!lastId) {
      return null;
    }
    const raw = window.sessionStorage.getItem(getSessionRunKey(lastId));
    if (!raw) {
      return null;
    }
    return JSON.parse(raw) as AgentRunResponse;
  } catch {
    return null;
  }
}

function formatRupiah(amount: number): string {
  return `Rp${Math.round(amount).toLocaleString("id-ID")}`;
}

function buildLocalFallbackRun(
  payload: CreateAgentRunRequest,
  plots: PlotFeatureCollection,
): AgentRunResponse {
  const requestedCodes = payload.plot_codes ?? [];
  const lowerGoal = payload.goal.toLowerCase();

  const matchedPlot =
    plots.features.find((f) => requestedCodes.includes(f.properties.code)) ??
    plots.features.find((f) =>
      lowerGoal.includes(f.properties.code.toLowerCase()),
    ) ??
    plots.features[0];

  const plotProps = matchedPlot?.properties;
  const isNoisy =
    Boolean(plotProps?.is_noisy_demo) ||
    lowerGoal.includes("blk-11") ||
    lowerGoal.includes("blk-12") ||
    lowerGoal.includes("noisy");

  const nowIso = new Date().toISOString();

  if (isNoisy) {
    const targetCode = plotProps?.code ?? "BRB-BLK-11";
    const targetName = plotProps?.name ?? "Petak Sidamulya Selatan (Noisy)";
    return {
      ...mockRunRejectedUncertainty,
      run_id: `mock-noisy-${Date.now().toString(36)}`,
      goal: payload.goal,
      trace_logs: [
        {
          step: "fetch_ndvi_timeseries",
          status: "ok",
          timestamp: nowIso,
          summary: `Mengambil observasi NDVI Sentinel-2 untuk ${targetCode} (${plotProps?.village ?? "Sidamulya"}). Tutupan awan rata-rata 62%.`,
        },
        {
          step: "predict_harvest_stats",
          status: "warning",
          timestamp: nowIso,
          summary:
            "Interval ketidakpastian ±6.8 hari melewati ambang batas ±3.0 hari. Pengiriman penawaran diblokir otomatis.",
        },
      ],
      forecast: mockRunRejectedUncertainty.forecast
        ? {
            ...mockRunRejectedUncertainty.forecast,
            plot_id:
              plotProps?.id ?? mockRunRejectedUncertainty.forecast.plot_id,
            plot_code: targetCode,
            plot_name: targetName,
          }
        : null,
      uncertainty_alert: mockRunRejectedUncertainty.uncertainty_alert
        ? {
            ...mockRunRejectedUncertainty.uncertainty_alert,
            checklist: [
              `Cek fisik leher batang (rebah >60%) di ${targetCode}`,
              "Ukur sampel berat umbi pada 3 titik acak",
            ],
          }
        : null,
    };
  }

  const targetCode = plotProps?.code ?? "BRB-WNS-01";
  const targetName = plotProps?.name ?? "Petak Klampok Utara 1";
  return {
    ...mockRunGate1,
    run_id: `mock-run-${Date.now().toString(36)}`,
    goal: payload.goal,
    trace_logs: [
      {
        step: "fetch_ndvi_timeseries",
        status: "ok",
        timestamp: nowIso,
        summary: `Mengambil 16 observasi NDVI Sentinel-2 untuk petak ${targetCode} (${plotProps?.village ?? "Klampok"}).`,
      },
      {
        step: "predict_harvest_stats",
        status: "ok",
        timestamp: nowIso,
        summary:
          "Estimasi panen 2026-12-29 (±1.4 hari, CI 95%), volume 1.200 kg. Lolos ambang ketidakpastian.",
      },
      {
        step: "match_buyers_and_route",
        status: "ok",
        timestamp: nowIso,
        summary:
          "Memilih pembeli optimal di koridor Brebes-Tegal via OSRM.",
      },
    ],
    forecast: mockRunGate1.forecast
      ? {
          ...mockRunGate1.forecast,
          plot_id: plotProps?.id ?? mockRunGate1.forecast.plot_id,
          plot_code: targetCode,
          plot_name: targetName,
        }
      : null,
  };
}

// Dashboard utama: peta MapLibre + goal input + trace log agen + approval queue.
export default function DashboardPage() {
  const [plots, setPlots] = useState<PlotFeatureCollection>(mockPlotsGeoJson);
  const [buyers, setBuyers] =
    useState<BuyerFeatureCollection>(mockBuyersGeoJson);
  const [marketPrice, setMarketPrice] =
    useState<MarketPriceResponse>(mockMarketPrice);
  const [backendOnline, setBackendOnline] = useState<boolean>(false);

  const [activeScenarioKey, setActiveScenarioKey] =
    useState<ScenarioKey | null>("gate1");
  const [activeRun, setActiveRun] = useState<AgentRunResponse | null>(
    mockRunGate1,
  );
  const [selectedPlotCode, setSelectedPlotCode] = useState<string | null>(
    mockRunGate1.forecast?.plot_code ?? "BRB-WNS-01",
  );
  const [hoveredBuyerId, setHoveredBuyerId] = useState<string | null>(null);
  const [isCreatingRun, setIsCreatingRun] = useState<boolean>(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  // Muat data referensi geospasial dari FastAPI bila aktif, atau gunakan mock lokal
  useEffect(() => {
    let cancelled = false;

    const restored = readLatestSessionRun();
    if (restored) {
      setActiveRun(restored);
      setActiveScenarioKey(null);
      if (restored.forecast?.plot_code) {
        setSelectedPlotCode(restored.forecast.plot_code);
      }
    }

    async function loadReferenceData(): Promise<void> {
      try {
        const [livePlots, liveBuyers, liveMarket] = await Promise.all([
          getPlots(),
          getBuyers(),
          getMarketPrices("bawang_merah"),
        ]);
        if (cancelled) {
          return;
        }
        setPlots(livePlots);
        setBuyers(liveBuyers);
        setMarketPrice(liveMarket);
        setBackendOnline(true);
      } catch {
        if (!cancelled) {
          setBackendOnline(false);
        }
      }
    }

    void loadReferenceData();

    return () => {
      cancelled = true;
    };
  }, []);

  const highlightedBuyerIds = useMemo(
    () => (hoveredBuyerId ? [hoveredBuyerId] : []),
    [hoveredBuyerId],
  );

  function handleSelectScenario(option: MockScenarioOption): void {
    const clonedRun: AgentRunResponse = JSON.parse(
      JSON.stringify(option.run),
    ) as AgentRunResponse;
    setActiveScenarioKey(option.key);
    setActiveRun(clonedRun);
    setHoveredBuyerId(null);
    setStatusNotice(null);
    if (clonedRun.forecast?.plot_code) {
      setSelectedPlotCode(clonedRun.forecast.plot_code);
    }
    saveRunSnapshotToSession(clonedRun);
  }

  function handleClearScenario(): void {
    setActiveScenarioKey(null);
    setActiveRun(null);
    setHoveredBuyerId(null);
    setStatusNotice(null);
  }

  async function handleSubmitGoal(
    payload: CreateAgentRunRequest,
  ): Promise<void> {
    setIsCreatingRun(true);
    setStatusNotice(null);
    setActiveScenarioKey(null);
    setHoveredBuyerId(null);

    const pendingRunId = `pending-${Date.now().toString(36)}`;
    setActiveRun({
      run_id: pendingRunId,
      thread_id: `thread-${pendingRunId}`,
      status: "running",
      goal: payload.goal,
      trace_logs: [
        {
          step: "fetch_ndvi_timeseries",
          status: "ok",
          timestamp: new Date().toISOString(),
          summary:
            "Memulai pembacaan observasi Sentinel-2 dan harga pasar referensi Brebes...",
        },
      ],
      forecast: null,
      allocations: [],
      route_geojson: null,
      uncertainty_alert: null,
      buyer_replies: [],
      final_order: null,
    });

    try {
      const created = await createRun(payload);
      setBackendOnline(true);
      setActiveRun(created);
      if (created.forecast?.plot_code) {
        setSelectedPlotCode(created.forecast.plot_code);
      }
      saveRunSnapshotToSession(created);
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 450));
      const fallbackRun = buildLocalFallbackRun(payload, plots);
      setBackendOnline(false);
      setActiveRun(fallbackRun);
      if (fallbackRun.forecast?.plot_code) {
        setSelectedPlotCode(fallbackRun.forecast.plot_code);
      }
      saveRunSnapshotToSession(fallbackRun);
      setStatusNotice(
        "Backend FastAPI belum aktif. Menampilkan simulasi respons agen dari mock lokal.",
      );
    } finally {
      setIsCreatingRun(false);
    }
  }

  const handleGate1Decision = useCallback(
    async (
      payload: ApproveGate1Request,
      runId: string,
    ): Promise<ApproveGate1Response> => {
      try {
        const response = await approveGate1(runId, payload);
        setBackendOnline(true);
        try {
          const updatedRun = await getRun(runId);
          setActiveRun(updatedRun);
          saveRunSnapshotToSession(updatedRun);
        } catch {
          setActiveRun((prev) =>
            prev ? { ...prev, status: response.status } : prev,
          );
        }
        return response;
      } catch {
        setBackendOnline(false);
        const nowIso = new Date().toISOString();

        if (payload.decision === "reject") {
          const cancelledResponse: ApproveGate1Response = {
            run_id: runId,
            status: "cancelled",
            offers_dispatched: 0,
            buyer_portal_url: `/buyer-reply/${runId}`,
            dispatched_at: nowIso,
          };

          setActiveRun((prev) => {
            if (!prev) {
              return prev;
            }
            const nextRun: AgentRunResponse = {
              ...prev,
              status: "cancelled",
              trace_logs: [
                ...prev.trace_logs,
                {
                  step: "dispatch_offers_gate_1",
                  status: "warning",
                  timestamp: nowIso,
                  summary: `Penawaran Gate 1 ditolak oleh admin.${payload.admin_note ? ` Catatan: ${payload.admin_note}` : ""}`,
                },
              ],
            };
            saveRunSnapshotToSession(nextRun);
            return nextRun;
          });
          setStatusNotice(
            "Simulasi mock lokal: Run dibatalkan oleh admin pada Gate 1.",
          );
          return cancelledResponse;
        }

        const editByBuyerId = new Map(
          (payload.edited_allocations ?? []).map((item) => [
            item.buyer_id,
            item,
          ]),
        );

        let dispatchedCount = 0;
        setActiveRun((prev) => {
          if (!prev) {
            return prev;
          }
          const updatedAllocations = prev.allocations.map((alloc) => {
            const edited = editByBuyerId.get(alloc.buyer_id);
            if (!edited) {
              return alloc;
            }
            const nextNetMargin =
              edited.allocated_kg > 0
                ? edited.allocated_kg * edited.offer_price_per_kg -
                  alloc.est_logistics_cost
                : 0;
            return {
              ...alloc,
              allocated_kg: edited.allocated_kg,
              offer_price_per_kg: edited.offer_price_per_kg,
              est_net_margin: nextNetMargin,
            };
          });

          dispatchedCount = updatedAllocations.filter(
            (a) => a.allocated_kg > 0,
          ).length;

          const nextRun: AgentRunResponse = {
            ...prev,
            status: "waiting_buyer",
            allocations: updatedAllocations,
            trace_logs: [
              ...prev.trace_logs,
              {
                step: "dispatch_offers_gate_1",
                status: "ok",
                timestamp: nowIso,
                summary: `Penawaran disetujui admin Gate 1 dan dikirim ke ${dispatchedCount} pembeli.${payload.admin_note ? ` Catatan: ${payload.admin_note}` : ""}`,
              },
            ],
          };
          saveRunSnapshotToSession(nextRun);
          return nextRun;
        });

        setStatusNotice(
          "Simulasi mock lokal: Penawaran terkirim. Buka Portal Respon Pembeli untuk mengirim balasan.",
        );

        return {
          run_id: runId,
          status: "waiting_buyer",
          offers_dispatched: Math.max(1, dispatchedCount),
          buyer_portal_url: `/buyer-reply/${runId}`,
          dispatched_at: nowIso,
        };
      }
    },
    [],
  );

  const handleGate2Decision = useCallback(
    async (
      payload: ApproveGate2Request,
      runId: string,
    ): Promise<ApproveGate2Response> => {
      try {
        const response = await approveGate2(runId, payload);
        setBackendOnline(true);
        setActiveRun((prev) => {
          if (!prev) {
            return prev;
          }
          const nextRun: AgentRunResponse = {
            ...prev,
            status: response.status,
            final_order: response.final_order ?? prev.final_order,
          };
          saveRunSnapshotToSession(nextRun);
          return nextRun;
        });
        return response;
      } catch {
        setBackendOnline(false);
        const nowIso = new Date().toISOString();

        if (payload.decision === "cancel") {
          setActiveRun((prev) => {
            if (!prev) {
              return prev;
            }
            const nextRun: AgentRunResponse = {
              ...prev,
              status: "cancelled",
              trace_logs: [
                ...prev.trace_logs,
                {
                  step: "confirm_order_gate_2",
                  status: "warning",
                  timestamp: nowIso,
                  summary: `Penguncian pesanan Gate 2 dibatalkan oleh admin.${payload.admin_note ? ` Catatan: ${payload.admin_note}` : ""}`,
                },
              ],
            };
            saveRunSnapshotToSession(nextRun);
            return nextRun;
          });
          setStatusNotice(
            "Simulasi mock lokal: Pesanan dibatalkan pada Gate 2.",
          );
          return {
            run_id: runId,
            status: "cancelled",
            final_order: null,
          };
        }

        let lockedOrder: FinalOrder =
          mockApproveGate2Response.final_order as FinalOrder;

        setActiveRun((prev) => {
          if (!prev) {
            return prev;
          }
          const items =
            prev.final_order && prev.final_order.items.length > 0
              ? prev.final_order.items
              : prev.buyer_replies
                  .filter((r) => r.action !== "decline" && r.agreed_kg > 0)
                  .map((r) => ({
                    buyer_id: r.buyer_id,
                    buyer_name: r.buyer_name ?? r.buyer_id,
                    agreed_kg: r.agreed_kg,
                    agreed_price_per_kg: r.agreed_price_per_kg,
                  }));

          const totalVolumeKg = items.reduce(
            (sum, item) => sum + item.agreed_kg,
            0,
          );
          const totalValueIdr = items.reduce(
            (sum, item) => sum + item.agreed_kg * item.agreed_price_per_kg,
            0,
          );

          lockedOrder = {
            order_code: `ORD-BRB-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-001`,
            locked_at: nowIso,
            total_volume_kg: totalVolumeKg,
            total_value_idr: totalValueIdr,
            items,
          };

          const nextRun: AgentRunResponse = {
            ...prev,
            status: "completed",
            final_order: lockedOrder,
            trace_logs: [
              ...prev.trace_logs,
              {
                step: "confirm_order_gate_2",
                status: "ok",
                timestamp: nowIso,
                summary: `Pesanan dikunci permanen dengan kode ${lockedOrder.order_code} (${totalVolumeKg.toLocaleString("id-ID")} kg, ${formatRupiah(totalValueIdr)}).`,
              },
            ],
          };
          saveRunSnapshotToSession(nextRun);
          return nextRun;
        });

        setStatusNotice(
          `Simulasi mock lokal: Pesanan berhasil dikunci (${lockedOrder.order_code}).`,
        );

        return {
          run_id: runId,
          status: "completed",
          final_order: lockedOrder,
        };
      }
    },
    [],
  );

  async function handleRefreshRun(): Promise<void> {
    if (!activeRun) {
      return;
    }
    try {
      const fresh = await getRun(activeRun.run_id);
      setBackendOnline(true);
      setActiveRun(fresh);
      saveRunSnapshotToSession(fresh);
    } catch {
      const sessionCopy = readLatestSessionRun();
      if (sessionCopy && sessionCopy.run_id === activeRun.run_id) {
        setActiveRun(sessionCopy);
        setStatusNotice(
          "Memuat pembaruan balasan pembeli dari penyimpanan sesi lokal.",
        );
      } else {
        setStatusNotice(
          "Belum ada pembaruan balasan baru. Buka Portal Respon Pembeli untuk mengirim balasan.",
        );
      }
    }
  }

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900">
      {/* Bar Dev Mock Scenario Switcher */}
      <div
        role="region"
        aria-label="Dev Mock Scenario Switcher"
        className="border-b border-slate-800 bg-slate-900 px-4 py-2 text-xs text-slate-200"
      >
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded bg-amber-400/20 px-2 py-0.5 font-mono text-[11px] font-semibold text-amber-300">
              DEV MOCK SCENARIO SWITCHER
            </span>
            <span className="text-[11px] text-slate-400">
              Mode API:{" "}
              <strong
                className={
                  backendOnline ? "text-emerald-400" : "text-amber-300"
                }
              >
                {backendOnline ? "FastAPI Aktif" : "Fallback Mock Lokal"}
              </strong>
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {MOCK_SCENARIOS.map((option) => {
              const isSelected = activeScenarioKey === option.key;
              return (
                <button
                  key={option.key}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => handleSelectScenario(option)}
                  className={`min-h-8 cursor-pointer rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-amber-400 ${
                    isSelected
                      ? "border-emerald-400 bg-emerald-500/20 font-semibold text-white"
                      : "border-slate-700 bg-slate-800 text-slate-300 hover:border-slate-600 hover:bg-slate-700"
                  }`}
                >
                  {option.label}
                </button>
              );
            })}
            <button
              type="button"
              onClick={handleClearScenario}
              className="min-h-8 cursor-pointer rounded-md border border-slate-700 bg-slate-800/60 px-2.5 py-1 text-[11px] font-medium text-slate-300 transition-colors hover:border-slate-600 hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-amber-400"
            >
              Kosongkan Run
            </button>
          </div>
        </div>
      </div>

      {/* Header Operasional Koperasi SoraGeo */}
      <header className="border-b border-slate-200 bg-white px-4 py-3.5 shadow-xs">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-lg font-bold tracking-tight text-slate-900 sm:text-xl">
                Sora (SoraGeo)
              </h1>
              <span className="rounded-md border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-800">
                Pilot Brebes: Wanasari & Bulakamba
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-600">
              Orkestrasi panen & distribusi koperasi bawang merah berbasis
              observasi NDVI Sentinel-2 dan Dual Human-in-the-Loop.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs">
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5">
              <span className="text-slate-500">Harga Referensi Brebes: </span>
              <strong className="font-bold text-slate-900">
                {formatRupiah(marketPrice.reference_price_per_kg)}/kg
              </strong>
              <span className="ml-1.5 text-[11px] text-slate-500">
                ({formatRupiah(marketPrice.price_range.min)} &ndash;{" "}
                {formatRupiah(marketPrice.price_range.max)})
              </span>
            </div>

            {activeRun && (
              <div className="flex items-center gap-2">
                <span
                  className={`inline-flex items-center rounded-md border px-2.5 py-1 text-xs font-semibold ${
                    RUN_STATUS_META[activeRun.status].badgeClass
                  }`}
                >
                  {RUN_STATUS_META[activeRun.status].label}
                </span>
                <Link
                  href={`/buyer-reply/${activeRun.run_id}`}
                  className="inline-flex min-h-9 items-center rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-emerald-700"
                >
                  Portal Pembeli
                </Link>
              </div>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-5">
        {statusNotice && (
          <div
            role="status"
            aria-live="polite"
            className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950"
          >
            <span>{statusNotice}</span>
            <button
              type="button"
              onClick={() => setStatusNotice(null)}
              className="cursor-pointer rounded px-2 py-0.5 font-semibold text-amber-900 hover:bg-amber-100 focus-visible:outline-2 focus-visible:outline-amber-800"
            >
              Tutup
            </button>
          </div>
        )}

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Kolom Kiri: Input Agen + Peta Geospasial + Trace Log */}
          <div className="space-y-5 lg:col-span-7">
            <AgentInput
              plots={plots}
              selectedPlotCode={selectedPlotCode}
              onSelectPlotCode={setSelectedPlotCode}
              onSubmitGoal={handleSubmitGoal}
              runStatus={activeRun?.status ?? null}
              isSubmitting={isCreatingRun}
              initialGoal={mockRunGate1.goal}
            />

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 px-0.5 text-xs text-slate-600">
                <span>
                  Peta Interaktif Klaster Brebes (Pusat{" "}
                  <code className="font-mono text-[11px]">
                    [{DEFAULT_MAP_CENTER[0]}, {DEFAULT_MAP_CENTER[1]}]
                  </code>
                  )
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  {selectedPlotCode && (
                    <span className="rounded border border-slate-300 bg-white px-2 py-0.5 font-medium text-slate-800">
                      Petak dipilih: <strong>{selectedPlotCode}</strong>
                    </span>
                  )}
                  {hoveredBuyerId && (
                    <span className="rounded border border-sky-300 bg-sky-50 px-2 py-0.5 font-medium text-sky-900">
                      Sorot pembeli aktif
                    </span>
                  )}
                </div>
              </div>

              <MapView
                plots={plots}
                buyers={buyers}
                routeGeoJson={activeRun?.route_geojson ?? null}
                selectedPlotCode={selectedPlotCode}
                highlightedBuyerIds={highlightedBuyerIds}
                onSelectPlot={(code) => setSelectedPlotCode(code)}
                onHoverBuyer={(buyerId) => setHoveredBuyerId(buyerId)}
                center={DEFAULT_MAP_CENTER}
                zoom={DEFAULT_MAP_ZOOM}
              />
            </div>

            <TraceLogPanel
              logs={activeRun?.trace_logs ?? []}
              runStatus={activeRun?.status ?? null}
              runId={activeRun?.run_id ?? null}
            />
          </div>

          {/* Kolom Kanan: Panel Persetujuan Kontekstual (Dual HITL & Guardrail) */}
          <div className="space-y-5 lg:col-span-5">
            {!activeRun && (
              <section
                aria-label="Status antrean persetujuan kosong"
                className="rounded-xl border border-dashed border-slate-300 bg-white p-6 text-center text-xs text-slate-600 shadow-xs"
              >
                <h2 className="text-sm font-semibold text-slate-900">
                  Belum Ada Sesi Agent Run Aktif
                </h2>
                <p className="mt-1.5 leading-relaxed">
                  Kirim tujuan operasional melalui panel{" "}
                  <strong>Instruksi Agen Koperasi</strong> atau pilih salah satu
                  skenario di <strong>Dev Mock Scenario Switcher</strong> bagian
                  atas untuk menguji Approval Gate 1, Guardrail Ketidakpastian,
                  dan Approval Gate 2.
                </p>
              </section>
            )}

            {activeRun && activeRun.status === "running" && (
              <section
                aria-label="Agen sedang memproses"
                role="status"
                className="rounded-xl border border-blue-200 bg-white p-5 text-xs text-slate-700 shadow-sm"
              >
                <div className="flex items-center gap-2.5">
                  <span
                    aria-hidden="true"
                    className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-blue-700 border-t-transparent"
                  />
                  <h2 className="text-sm font-semibold text-slate-900">
                    Mengeksekusi Alur Geospasial & Kuantitatif...
                  </h2>
                </div>
                <p className="mt-2 text-slate-600">
                  Tujuan: <span className="italic">{activeRun.goal}</span>
                </p>
              </section>
            )}

            {activeRun &&
              (activeRun.status === "waiting_gate_1" ||
                activeRun.status === "rejected_uncertainty") && (
                <ApprovalGate1
                  run={activeRun}
                  activeBuyerId={hoveredBuyerId}
                  onHoverBuyerId={setHoveredBuyerId}
                  onSelectPlotCode={setSelectedPlotCode}
                  onSubmitDecision={handleGate1Decision}
                />
              )}

            {activeRun && activeRun.status === "waiting_buyer" && (
              <section
                aria-label="Menunggu balasan pembeli"
                className="rounded-xl border border-indigo-200 bg-white p-5 text-xs text-slate-800 shadow-sm"
              >
                <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-200 pb-3">
                  <div>
                    <h2 className="text-base font-semibold text-slate-900">
                      Menunggu Respons Pembeli
                    </h2>
                    <p className="mt-0.5 text-slate-600">
                      Penawaran Gate 1 sudah dikirim. Alur agen akan berpindah
                      ke Approval Gate 2 setelah webhook balasan pembeli masuk.
                    </p>
                  </div>
                  <span className="rounded-md border border-indigo-300 bg-indigo-50 px-2.5 py-1 font-semibold text-indigo-800">
                    waiting_buyer
                  </span>
                </div>

                <ul className="mt-3.5 space-y-2">
                  {activeRun.allocations.map((alloc) => (
                    <li
                      key={alloc.buyer_id}
                      onMouseEnter={() => setHoveredBuyerId(alloc.buyer_id)}
                      onMouseLeave={() => setHoveredBuyerId(null)}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2"
                    >
                      <div>
                        <p className="font-semibold text-slate-900">
                          {alloc.buyer_name}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {alloc.allocated_kg.toLocaleString("id-ID")} kg @{" "}
                          {formatRupiah(alloc.offer_price_per_kg)}/kg
                        </p>
                      </div>
                      <span className="rounded border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-900">
                        Menunggu Webhook
                      </span>
                    </li>
                  ))}
                </ul>

                <div className="mt-4 flex flex-wrap items-center gap-2.5">
                  <Link
                    href={`/buyer-reply/${activeRun.run_id}`}
                    className="inline-flex min-h-11 items-center rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
                  >
                    Buka Portal Respon Pembeli
                  </Link>
                  <button
                    type="button"
                    onClick={() => void handleRefreshRun()}
                    className="min-h-11 cursor-pointer rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-600"
                  >
                    Periksa Balasan Masuk
                  </button>
                </div>
              </section>
            )}

            {activeRun &&
              (activeRun.status === "waiting_gate_2" ||
                activeRun.status === "completed") && (
                <ApprovalGate2
                  run={activeRun}
                  onHoverBuyerId={setHoveredBuyerId}
                  onSubmitDecision={handleGate2Decision}
                />
              )}

            {activeRun && activeRun.status === "cancelled" && (
              <section
                aria-label="Sesi run dibatalkan"
                className="rounded-xl border border-slate-300 bg-white p-5 text-xs text-slate-700 shadow-sm"
              >
                <div className="flex items-center justify-between gap-2 border-b border-slate-200 pb-3">
                  <h2 className="text-base font-semibold text-slate-900">
                    Eksekusi Run Dibatalkan
                  </h2>
                  <span className="rounded-md border border-slate-300 bg-slate-100 px-2.5 py-1 font-semibold text-slate-700">
                    cancelled
                  </span>
                </div>
                <p className="mt-3 leading-relaxed text-slate-600">
                  Sesi run <code className="font-mono">{activeRun.run_id}</code>{" "}
                  telah dibatalkan oleh admin. Anda dapat memulai analisis baru
                  melalui formulir instruksi agen atau memilih skenario lain.
                </p>
              </section>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
