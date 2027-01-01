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
import { canRestore, usableRun, resolveDecision, type Recovery, type Receipt } from "../lib/decision";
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
const MAX_REPLY_CHECKS = 3;
const RECOVERY_TIMEOUT_MS = 8000;

// Batasi juga pembacaan body. Respons setelah batas waktu tidak boleh mengubah UI.
async function readStatus(id: string): Promise<AgentRunResponse | undefined> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => {
      resolve(undefined);
      controller.abort();
    }, RECOVERY_TIMEOUT_MS);
  });
  try {
    return await Promise.race([getRun(id, controller.signal), timeout]);
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

const SLOW_AFTER_MS = 12_000;
// Simpan hanya tahap per ID di tab ini. Jangan simpan isi transaksi atau token.
function marker(id: string, value?: string): string | null {
  try {
    const key = id === "" ? "sora:creating" : "sora:stage:" + id;
    if (value !== undefined) window.sessionStorage.setItem(key, value);
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function gateChannel(id: string) {
  try {
    return window.BroadcastChannel ? new window.BroadcastChannel("sora:gate:" + id) : null;
  } catch {
    return null;
  }
}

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
  const [goal, setGoal] = useState<string | null>(null);
  const [run, setRun] = useState<AgentRunResponse | null>(null);
  const [loadingRunId, setLoadingRunId] = useState(initialRunId);
  const checkingGate = useRef(false);
  const deciding = useRef(false);
  const generation = useRef(0);
  const [retryId, setRetryId] = useState<string | null>(null);
  const [creationUnknown, setCreationUnknown] = useState(false);
  const [creationId, setCreationId] = useState<string | null>(null);
  const starting = useRef(false);
  const [recovery, setRecovery] = useState<Recovery | null>(null);
  const [activity, setActivity] = useState<"idle" | "checking" | "working">("idle");
  const busy = activity !== "idle";
  const [awaitingAgent, setAwaitingAgent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [focusedBuyerId, setFocusedBuyerId] = useState<string | null>(null);

  // Segarkan warna peta, legenda dan tombol pada pergantian hari WIB.
  const hasDates = plots.features.length > 0 || !!run?.forecast;
  useEffect(() => {
    if (!hasDates) return;
    let timer: ReturnType<typeof setTimeout>;
    function schedule() {
      const day = 86_400_000;
      const delay = day - ((Date.now() + 7 * 3_600_000) % day);
      timer = setTimeout(() => {
        setPlots(current => ({ ...current }));
        schedule();
      }, delay);
    }
    schedule();
    return () => clearTimeout(timer);
  }, [hasDates]);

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
    const id = next?.run_id;
    if (!id) return;
    window.history.replaceState(null, "", `/?run=${encodeURIComponent(id)}`);
    if (!canRestore(marker(id), next.status)) {
      setRetryId(id);
      return;
    }
    if (!usableRun(next)) {
      if (["completed", "waiting_gate_2", "rejected_uncertainty"].includes(next.status)) {
        marker(id, next.status);
      }
      setRetryId(id);
      return;
    }
    if (marker("") === "pending:" + id) {
      marker("", "");
      setCreationUnknown(false);
      setCreationId(null);
    }
    generation.current++;
    deciding.current = false;
    setActivity("idle");
    marker(id, next.status);
    setRetryId(null);
    setRecovery(null);
    setRun(next);
    setError(null);
    setFocusedBuyerId(null);
    if (next.status !== "waiting_buyer") setAwaitingAgent(false);
  }, []);

  const restoring = useRef(initialRunId !== null);
  useEffect(() => {
    if (!initialRunId) {
      const saved = marker("");
      setCreationUnknown(!!saved);
      if (saved?.startsWith("pending:")) setCreationId(saved.slice(8));
      return;
    }
    let active = true;
    void readStatus(initialRunId).then((next) => {
      if (!active) return;
      if (next?.run_id === initialRunId) showRun(next);
      else setRetryId(initialRunId);
      setLoadingRunId(null);
    });
    return () => { active = false; };
  }, [initialRunId, showRun]);

  // Peer tabs send only a hint. Only the server can advance this tab.
  useEffect(() => {
    if (!run || retryId || recovery ||
        (run.status !== "waiting_gate_1" && run.status !== "waiting_gate_2")) return;
    const previous = run;
    let active = true;
    let queued = false;
    let reading = false;
    async function refresh() {
      if (!active || deciding.current) return;
      if (reading) { queued = true; return; }
      reading = true;
      const revision = generation.current;
      checkingGate.current = true;
      setActivity("checking");
      const next = await readStatus(previous.run_id);
      if (!active) return;
      reading = false;
      if (revision !== generation.current) return;
      if (queued) {
        queued = false;
        void refresh();
        return;
      }
      checkingGate.current = false;
      setActivity("idle");
      if (!next || next.run_id !== previous.run_id || !usableRun(next) ||
          !canRestore(previous.status, next.status)) {
        setRetryId(previous.run_id);
      } else if (next.status !== previous.status) {
        showRun(next);
      }
    }
    const channel = gateChannel(previous.run_id);
    channel?.addEventListener("message", refresh);
    window.addEventListener?.("focus", refresh);
    window.addEventListener?.("pageshow", refresh);
    return () => {
      active = false;
      checkingGate.current = false;
      channel?.close();
      window.removeEventListener?.("focus", refresh);
      window.removeEventListener?.("pageshow", refresh);
    };
  }, [run, retryId, recovery, showRun]);

  async function retryRead(id: string) {
    if (deciding.current) return;
    deciding.current = true;
    setActivity("working");
    const next = await readStatus(id);
    if (next?.run_id === id) showRun(next);
    else setError("Status belum tersedia. Periksa lagi tanpa mengirim ulang.");
    deciding.current = false;
    setActivity("idle");
  }

  // Polling hanya saat agen bekerja. Saat menunggu pembeli, BuyerOffersPanel yang memantau.
  const runId = run?.run_id;
  const polling = run?.status === "running" && !retryId;
  useEffect(() => {
    if (!runId || !polling) return;
    const id = runId;
    let active = true;
    let timer = setTimeout(poll, POLL_INTERVAL_MS);
    // Permintaan berikutnya menunggu yang ini selesai, supaya jawaban lama tidak menimpa yang baru.
    async function poll() {
      const latest = await readStatus(id);
      if (!active) return;
      if (latest?.run_id !== id) {
        setRetryId(id);
        return;
      }
      showRun(latest);
      if (latest.status !== "running") return;
      timer = setTimeout(poll, POLL_INTERVAL_MS);
    }
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [runId, polling, showRun]);

  // Setelah balasan ditutup, salinan lama tidak boleh membuka Gate 1 lagi.
  useEffect(() => {
    if (!awaitingAgent || run?.status !== "waiting_buyer") return;
    const previous = run;
    const pending: Recovery = { gate: "waiting_buyer", result: "replies_closed" };
    let active = true;
    let attempts = 0;
    let timer = setTimeout(check, POLL_INTERVAL_MS);
    async function check() {
      const latest = await readStatus(previous.run_id);
      if (!active) return;
      const resolved = resolveDecision(previous, pending, latest);
      if (resolved) {
        showRun(resolved);
      } else if (++attempts < MAX_REPLY_CHECKS) {
        timer = setTimeout(check, POLL_INTERVAL_MS);
      } else {
        setAwaitingAgent(false);
        setRecovery(pending);
      }
    }
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [awaitingAgent, run, showRun]);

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

  async function start(effectiveGoal: string) {
    if (starting.current) return;
    if (creationUnknown || marker("")) {
      setCreationUnknown(true);
      return;
    }
    starting.current = true;
    const requestId = window.crypto?.randomUUID?.();
    setCreationId(requestId ?? null);
    marker("", requestId ? "pending:" + requestId : "pending");
    setActivity("working");
    setError(null);
    const revision = generation.current;
    const timer = setTimeout(() => setCreationUnknown(true), SLOW_AFTER_MS);
    try {
      const next = await createRun({
        request_id: requestId,
        goal: effectiveGoal,
        ...(plotCode && { plot_codes: [plotCode] }),
      });
      if (revision !== generation.current) return;
      if (!next?.run_id) throw new Error();
      showRun(next);
      marker("", "");
      setCreationUnknown(false);
    } catch (cause) {
      if (revision !== generation.current) return;
      if (cause instanceof ApiError && [400, 401, 403, 404, 422, 429].includes(cause.status)) {
        marker("", "");
        setCreationUnknown(false);
        setError(messageOf(cause));
      } else {
        setCreationUnknown(true);
      }
    } finally {
      clearTimeout(timer);
      starting.current = false;
      setActivity("idle");
    }
  }

  async function checkDecision(previous: AgentRunResponse, pending: Recovery) {
    const current = generation.current;
    const resolved = resolveDecision(previous, pending) ??
      resolveDecision(previous, pending, await readStatus(previous.run_id));
    if (generation.current !== current) return;
    if (resolved) {
      setRecovery(null);
      showRun(resolved);
    } else {
      setRecovery(pending);
    }
  }

  async function decide(previous: AgentRunResponse, send: () => Promise<Receipt>) {
    if (checkingGate.current || deciding.current || recovery || retryId) return;
    deciding.current = true;
    setActivity("working");
    setError(null);
    const current = generation.current;
    const gate = previous.status;
    marker(previous.run_id, "pending:" + gate);
    const timer = setTimeout(() => {
      setRecovery({ gate, result: "unknown" });
      deciding.current = false;
      setActivity("idle");
    }, SLOW_AFTER_MS);
    try {
      let pending: Recovery;
      try {
        const receipt = await send();
        if (generation.current !== current) return;
        pending = receipt?.run_id === previous.run_id && !!receipt.status
          ? { gate, result: "accepted", receipt }
          : { gate, result: "unknown" };
      } catch (cause) {
        if (generation.current !== current) return;
        if (cause instanceof ApiError && [400, 401, 403, 422].includes(cause.status)) {
          generation.current++;
          deciding.current = false;
          setActivity("idle");
          marker(previous.run_id, gate);
          setRecovery(null);
          setError(messageOf(cause));
          return;
        }
        const conflict = cause instanceof ApiError && cause.status === 409;
        pending = { gate, result: conflict ? "conflict" : "unknown" };
      }
      clearTimeout(timer);
      if (pending.receipt && pending.receipt.status !== gate &&
          canRestore("pending:" + gate, pending.receipt.status)) {
        marker(previous.run_id, pending.receipt.status);
      }
      const channel = gateChannel(previous.run_id);
      channel?.postMessage("refresh");
      channel?.close();
      await checkDecision(previous, pending);
    } finally {
      clearTimeout(timer);
      if (generation.current === current) {
        deciding.current = false;
        setActivity("idle");
      }
    }
  }

  async function refreshDecision() {
    if (!run || !recovery || deciding.current) return;
    const current = generation.current;
    deciding.current = true;
    setActivity("working");
    try {
      await checkDecision(run, recovery);
    } finally {
      if (current === generation.current) {
        deciding.current = false;
        setActivity("idle");
      }
    }
  }

  // Muat halaman baru, bukan sekadar mengosongkan state, supaya tombol Kembali di browser
  // membuka lagi penjualan yang tadi.
  function startOver() {
    window.location.assign("/");
  }

  const final = run?.status === "completed";
  const selected = final ? run.final_order?.items : run?.allocations;
  const allocatedIds = Array.isArray(selected) ? selected.map(item => item?.buyer_id).filter(Boolean) : [];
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
        buyers={final ? {
          ...buyers,
          features: buyers.features.filter(buyer => allocatedIds.includes(buyer.properties.id)),
        } : buyers}
        routeGeoJson={final ? null : run?.route_geojson}
        selectedPlotCode={run?.forecast?.plot_code ?? plotCode}
        highlightedBuyerIds={!final && focusedBuyerId ? [focusedBuyerId] : allocatedIds}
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
            {(recovery || retryId) && (
              <p className="mb-2 text-sm font-medium text-slate-700">
                Tahap terakhir yang diketahui
              </p>
            )}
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
        ) : retryId ? (
          <div role="alert">
            <p>Data penjualan belum lengkap atau belum terbaru. Jangan kirim ulang.</p>
            <button className={secondaryButton} disabled={busy} onClick={() => retryRead(retryId)}>
              Periksa status
            </button>
          </div>
        ) : creationUnknown && !run ? (
          <div role="alert">
            <p>Permintaan mungkin sudah diterima. Memulai lagi dapat membuat penjualan ganda.</p>
            {creationId && <button className={secondaryButton} onClick={() => retryRead(creationId)}>
              Periksa status
            </button>}
            {!busy && <button className={secondaryButton} onClick={() => {
              marker("", "");
              setCreationUnknown(false);
            }}>Kembali ke formulir</button>}
          </div>
        ) : recovery ? (
          <div role="status">
            <p>
              {recovery.result === "accepted"
                ? "Keputusan diterima."
                : recovery.result === "conflict"
                  ? "Tahap persetujuan sudah berubah."
                  : recovery.result === "replies_closed"
                    ? "Agen sedang melanjutkan proses."
                    : "Keputusan belum bisa dipastikan."}{" "}
              Status terbaru belum tersedia. Jangan kirim ulang.
            </p>
            <button type="button" disabled={busy} onClick={refreshDecision}
              className={`${secondaryButton} mt-3`}>
              {busy ? "Memeriksa..." : "Periksa status"}
            </button>
          </div>
        ) : working || run?.status === "running" ? (
          <>
            {working && <p role="status">Jangan muat ulang sebelum ID tersedia. Mengulang permintaan dapat membuat penjualan ganda.</p>}
            <Working />
          </>
        ) : run ? (
          <div
            key={run.status}
            className="animate-stage motion-reduce:animate-none"
          >
            <RunStage
              run={run}
              buyers={buyers}
              busy={busy}
              checking={activity === "checking"}
              onGate1={(payload) =>
                decide(run, () => approveGate1(run.run_id, payload))
              }
              onGate2={(payload) =>
                decide(run, () => approveGate2(run.run_id, payload))
              }
              onRepliesClosed={() => {
                marker(run.run_id, "pending:waiting_buyer");
                setAwaitingAgent(true);
              }}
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
            <TraceLogPanel logs={Array.isArray(run.trace_logs) ? run.trace_logs : []} />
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
  checking: boolean;
  onGate1: ComponentProps<typeof ApprovalGate1>["onDecide"];
  onGate2: ComponentProps<typeof ApprovalGate2>["onDecide"];
  onRepliesClosed: () => void;
  onFocusBuyer: (buyerId: string | null) => void;
}

function RunStage({
  run,
  buyers,
  busy,
  checking,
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
          checking={checking}
          onDecide={onGate1}
          onFocusBuyer={onFocusBuyer}
        />
      );
    case "waiting_buyer":
      return (
        <BuyerOffersPanel runId={run.run_id} onReadyForGate2={onRepliesClosed} />
      );
    case "waiting_gate_2":
      return <ApprovalGate2 run={run} busy={busy} checking={checking} onDecide={onGate2} />;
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
