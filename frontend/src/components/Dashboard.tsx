"use client";

// Dashboard pengurus koperasi: peta di kiri, satu keputusan di panel kanan.
import { PlusIcon } from "@phosphor-icons/react/ssr";
import {
  type ComponentProps,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  ApiError,
  approveGate1,
  approveGate2,
  createRun,
  getBuyers,
  getMarketPrices,
  getPlots,
  getRun,
} from "../lib/api";
import type {
  AgentRunResponse,
  BuyerFeatureCollection,
  MarketPriceResponse,
  PlotFeatureCollection,
} from "../types/contract";
import { AgentInput } from "./AgentInput";
import { ApprovalGate1 } from "./ApprovalGate1";
import { ApprovalGate2 } from "./ApprovalGate2";
import { BuyerOffersPanel } from "./BuyerOffersPanel";
import { MapView } from "./MapView";
import { CancelledOutcome, CompletedOutcome, RejectedOutcome } from "./RunOutcome";
import { RunProgress } from "./RunProgress";
import { SoraMark } from "./SoraMark";
import { TraceLogPanel } from "./TraceLogPanel";
import { ErrorNote, secondaryButton } from "./ui";

const POLL_INTERVAL_MS = 2000;
const SLOW_AFTER_MS = 12_000;
const DEFAULT_GOAL =
  "Kapan bawang merah ini siap panen, dan ke siapa sebaiknya dijual?";
const NO_PLOTS: PlotFeatureCollection = {
  type: "FeatureCollection",
  features: [],
};
const NO_BUYERS: BuyerFeatureCollection = {
  type: "FeatureCollection",
  features: [],
};

export function Dashboard({ initialRunId }: { initialRunId: string | null }) {
  const [plots, setPlots] = useState(NO_PLOTS);
  const [buyers, setBuyers] = useState(NO_BUYERS);
  const [price, setPrice] = useState<MarketPriceResponse | null>(null);
  const [loadingMap, setLoadingMap] = useState(true);
  const [mapError, setMapError] = useState<string | null>(null);

  const [plotCode, setPlotCode] = useState<string | null>(null);
  const [goal, setGoal] = useState(DEFAULT_GOAL);
  const [run, setRun] = useState<AgentRunResponse | null>(null);
  const [loadingRunId, setLoadingRunId] = useState(initialRunId);
  const [busy, setBusy] = useState(false);
  const [awaitingAgent, setAwaitingAgent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [focusedBuyerId, setFocusedBuyerId] = useState<string | null>(null);

  const loadMapData = useCallback(async () => {
    setMapError(null);
    setLoadingMap(true);
    const [plotsResult, buyersResult, priceResult] = await Promise.allSettled([
      getPlots(),
      getBuyers(),
      getMarketPrices(),
    ]);
    if (plotsResult.status === "fulfilled") setPlots(plotsResult.value);
    if (buyersResult.status === "fulfilled") setBuyers(buyersResult.value);
    if (priceResult.status === "fulfilled") setPrice(priceResult.value);
    const failed = [plotsResult, buyersResult].find(
      (result) => result.status === "rejected",
    );
    if (failed) setMapError(messageOf(failed.reason));
    setLoadingMap(false);
  }, []);

  useEffect(() => {
    void loadMapData();
  }, [loadMapData]);

  const showRun = useCallback((next: AgentRunResponse) => {
    setRun(next);
    setError(null);
    if (next.status !== "waiting_buyer") setAwaitingAgent(false);
    window.history.replaceState(null, "", `/?run=${next.run_id}`);
  }, []);

  const restoring = useRef(initialRunId !== null);
  useEffect(() => {
    if (!initialRunId) return;
    getRun(initialRunId)
      .then(showRun)
      .catch((cause) => {
        restoring.current = false;
        setError(messageOf(cause));
      })
      .finally(() => setLoadingRunId(null));
  }, [initialRunId, showRun]);

  // Polling hanya saat agen bekerja. Saat menunggu pembeli, BuyerOffersPanel yang memantau.
  const runId = run?.run_id;
  const polling = run?.status === "running" || awaitingAgent;
  useEffect(() => {
    if (!runId || !polling) return;
    const id = runId;
    let active = true;
    let timer = setTimeout(poll, POLL_INTERVAL_MS);
    // Permintaan berikutnya menunggu yang ini selesai, supaya jawaban lama tidak menimpa yang baru.
    async function poll() {
      try {
        const latest = await getRun(id);
        if (!active) return;
        showRun(latest);
      } catch (cause) {
        if (!active) return;
        setError(messageOf(cause));
        if (cause instanceof ApiError && cause.status === 404) return;
      }
      timer = setTimeout(poll, POLL_INTERVAL_MS);
    }
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [runId, polling, showRun]);

  // Setelah tahap berganti, pindahkan fokus ke isi panel yang baru. Run yang dipulihkan
  // dari URL tidak ikut, supaya fokus tidak meloncat saat halaman baru dibuka.
  const panelRef = useRef<HTMLDivElement>(null);
  const status = run?.status;
  useEffect(() => {
    if (!status) return;
    if (restoring.current) {
      restoring.current = false;
      return;
    }
    const panel = panelRef.current;
    if (!panel) return;
    // Di layar lebar panelnya sendiri yang menggulir, di HP seluruh halaman.
    panel.scrollTop = 0;
    panel.scrollIntoView({ block: "start" });
    panel.focus({ preventScroll: true });
  }, [status]);

  async function start() {
    setBusy(true);
    setError(null);
    try {
      showRun(
        await createRun({
          goal: goal.trim(),
          ...(plotCode && { plot_codes: [plotCode] }),
        }),
      );
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  }

  async function decide(id: string, send: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await send();
      showRun(await getRun(id));
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 409) {
        // Keputusan sudah diambil di tab lain: tampilkan tahap yang sebenarnya.
        await getRun(id).then(showRun).catch(() => undefined);
      }
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  }

  // Muat halaman baru, bukan sekadar mengosongkan state, supaya tombol Kembali di browser
  // membuka lagi penjualan yang tadi.
  function startOver() {
    window.location.assign("/");
  }

  const allocatedIds = run?.allocations.map((item) => item.buyer_id) ?? [];
  const working = busy && !run;

  return (
    <div className="flex min-h-dvh flex-col lg:grid lg:h-dvh lg:grid-cols-[minmax(0,1fr)_29rem] lg:grid-rows-[auto_minmax(0,1fr)]">
      <header className="flex min-h-16 items-center justify-between gap-4 border-b border-slate-300 px-5 py-2.5 lg:col-start-2 lg:row-start-1 lg:border-l">
        <div className="flex items-center gap-3">
          <SoraMark />
          <div>
            <h1 className="text-lg leading-tight font-bold">Sora</h1>
            <p
              className={`text-sm whitespace-nowrap text-slate-700 ${run ? "max-sm:hidden" : ""}`}
            >
              Koperasi bawang merah Brebes
            </p>
          </div>
        </div>
        {run && (
          <button
            type="button"
            onClick={startOver}
            className={`${secondaryButton} shrink-0 gap-2`}
          >
            <PlusIcon aria-hidden="true" weight="bold" className="size-4" />
            Penjualan baru
          </button>
        )}
      </header>

      <MapView
        plots={plots}
        buyers={buyers}
        routeGeoJson={run?.route_geojson}
        selectedPlotCode={run?.forecast?.plot_code ?? plotCode}
        highlightedBuyerIds={focusedBuyerId ? [focusedBuyerId] : allocatedIds}
        onSelectPlot={run || busy ? undefined : setPlotCode}
        className="h-[42dvh] shrink-0 lg:col-start-1 lg:row-span-2 lg:row-start-1 lg:h-full"
      />

      <main
        ref={panelRef}
        tabIndex={-1}
        // relative: teks sr-only di dalamnya ikut tergulung panel, bukan memanjangkan halaman.
        className="relative grow scroll-pb-24 px-5 pt-5 outline-none lg:col-start-2 lg:row-start-2 lg:min-h-0 lg:overflow-y-auto lg:border-l lg:border-slate-300"
      >
        {run && (
          <div className="mb-7">
            <RunProgress status={run.status} />
          </div>
        )}

        {mapError && (
          <div className="mb-5">
            <ErrorNote>
              Data petak atau pembeli belum bisa dimuat. {mapError}{" "}
              <button
                type="button"
                onClick={loadMapData}
                className="font-semibold underline underline-offset-4"
              >
                Muat ulang data
              </button>
            </ErrorNote>
          </div>
        )}
        {error && (
          <div className="mb-5">
            <ErrorNote>{error}</ErrorNote>
          </div>
        )}

        {loadingRunId ? (
          <p role="status">Memuat penjualan terakhir…</p>
        ) : working || run?.status === "running" ? (
          <Working />
        ) : run ? (
          <div
            key={run.status}
            className="animate-stage motion-reduce:animate-none"
          >
            <RunStage
              run={run}
              buyers={buyers}
              busy={busy}
              onGate1={(payload) =>
                decide(run.run_id, () => approveGate1(run.run_id, payload))
              }
              onGate2={(payload) =>
                decide(run.run_id, () => approveGate2(run.run_id, payload))
              }
              onRepliesClosed={() => setAwaitingAgent(true)}
              onFocusBuyer={setFocusedBuyerId}
            />
          </div>
        ) : (
          <AgentInput
            plots={plots}
            loadingPlots={loadingMap}
            price={price}
            goal={goal}
            onGoalChange={setGoal}
            plotCode={plotCode}
            onPlotChange={setPlotCode}
            busy={busy}
            onSubmit={start}
          />
        )}

        {run && (
          <div className="mt-9">
            <TraceLogPanel logs={run.trace_logs} />
          </div>
        )}

        <p className="mt-9 mb-8 border-t border-slate-300 pt-4 text-sm text-slate-700">
          Simulasi untuk Tech League 2026. Petak, nilai NDVI, harga acuan,
          permintaan pembeli, dan kontaknya adalah data contoh, bukan transaksi
          asli.
        </p>
      </main>
    </div>
  );
}

function Working() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SLOW_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <section role="status" aria-label="Agen sedang bekerja">
      <h2 className="text-2xl font-semibold">Agen sedang bekerja</h2>
      <p className="mt-2 text-slate-700">
        Agen mengambil data NDVI, menghitung perkiraan panen, lalu mencocokkan
        pembeli. Tetap di halaman ini sampai hasilnya muncul.
      </p>
      {slow && (
        <p className="mt-2 text-slate-700">
          Lebih lama dari biasanya. Kalau Gemini atau layanan rute tidak
          menjawab, agen lanjut dengan perhitungan cadangan.
        </p>
      )}
      <div
        aria-hidden="true"
        className="mt-6 space-y-3 motion-safe:animate-pulse"
      >
        <div className="h-8 w-2/3 rounded-md bg-slate-200" />
        <div className="h-11 rounded-md bg-slate-200" />
        <div className="h-24 rounded-md bg-slate-200" />
      </div>
    </section>
  );
}

interface RunStageProps {
  run: AgentRunResponse;
  buyers: BuyerFeatureCollection;
  busy: boolean;
  onGate1: ComponentProps<typeof ApprovalGate1>["onDecide"];
  onGate2: ComponentProps<typeof ApprovalGate2>["onDecide"];
  onRepliesClosed: () => void;
  onFocusBuyer: (buyerId: string | null) => void;
}

function RunStage({
  run,
  buyers,
  busy,
  onGate1,
  onGate2,
  onRepliesClosed,
  onFocusBuyer,
}: RunStageProps) {
  switch (run.status) {
    case "waiting_gate_1":
      return (
        <ApprovalGate1
          run={run}
          buyers={buyers}
          busy={busy}
          onDecide={onGate1}
          onFocusBuyer={onFocusBuyer}
        />
      );
    case "waiting_buyer":
      return (
        <BuyerOffersPanel runId={run.run_id} onReadyForGate2={onRepliesClosed} />
      );
    case "waiting_gate_2":
      return <ApprovalGate2 run={run} busy={busy} onDecide={onGate2} />;
    case "rejected_uncertainty":
      return run.uncertainty_alert ? (
        <RejectedOutcome forecast={run.forecast} alert={run.uncertainty_alert} />
      ) : null;
    case "completed":
      return run.final_order ? <CompletedOutcome order={run.final_order} /> : null;
    case "cancelled":
      return <CancelledOutcome />;
    default:
      return null;
  }
}

function messageOf(error: unknown): string {
  return error instanceof ApiError
    ? error.message
    : "Ada gangguan di halaman ini. Muat ulang, lalu coba lagi.";
}
