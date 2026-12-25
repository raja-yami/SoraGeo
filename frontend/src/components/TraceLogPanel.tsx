"use client";

import { useMemo } from "react";
import type {
  RunStatus,
  TraceLogItem,
  TraceLogStatus,
} from "../types/contract";

export interface TraceLogPanelProps {
  logs?: TraceLogItem[];
  runStatus?: RunStatus | null;
  runId?: string | null;
  className?: string;
}

interface StatusBadgeMeta {
  label: string;
  badgeClass: string;
  dotClass: string;
}

const STATUS_BADGE_META: Record<TraceLogStatus, StatusBadgeMeta> = {
  ok: {
    label: "OK",
    badgeClass: "border-emerald-300 bg-emerald-50 text-emerald-800",
    dotClass: "bg-emerald-600",
  },
  warning: {
    label: "WARNING",
    badgeClass: "border-amber-300 bg-amber-50 text-amber-900",
    dotClass: "bg-amber-500",
  },
  error: {
    label: "ERROR",
    badgeClass: "border-rose-300 bg-rose-50 text-rose-800",
    dotClass: "bg-rose-600",
  },
};

const STEP_LABELS: Record<string, string> = {
  fetch_ndvi_timeseries: "Observasi Deret Waktu NDVI",
  predict_harvest_stats: "Estimasi Panen & Interval Ketidakpastian",
  match_buyers_and_route: "Optimasi Alokasi Pembeli & Rute OSRM",
  dispatch_offers_gate_1: "Pengiriman Penawaran (Gate 1)",
  process_buyer_replies: "Konsolidasi Balasan Pembeli",
  confirm_order_gate_2: "Penguncian Pesanan Final (Gate 2)",
};

function formatStepTitle(step: string): string {
  if (STEP_LABELS[step]) {
    return STEP_LABELS[step];
  }
  return step
    .split("_")
    .filter((part) => part.length > 0)
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join(" ");
}

function formatLogTimestamp(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return iso;
  }
  const datePart = parsed.toLocaleDateString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
  const timePart = parsed.toLocaleTimeString("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  return `${timePart} · ${datePart}`;
}

// Komponen panel log langkah penalaran & pemanggilan tool agen secara real-time.
export function TraceLogPanel({
  logs = [],
  runStatus = null,
  runId = null,
  className = "",
}: TraceLogPanelProps = {}) {
  const chronologicalLogs = useMemo(() => {
    return logs
      .map((item, index) => ({
        item,
        index,
        epoch: Date.parse(item.timestamp),
      }))
      .sort((a, b) => {
        const aValid = !Number.isNaN(a.epoch);
        const bValid = !Number.isNaN(b.epoch);
        if (aValid && bValid && a.epoch !== b.epoch) {
          return a.epoch - b.epoch;
        }
        return a.index - b.index;
      })
      .map((entry) => entry.item);
  }, [logs]);

  return (
    <section
      aria-label="Log penalaran agen"
      className={`rounded-xl border border-slate-200 bg-white p-4 text-slate-800 shadow-sm sm:p-5 ${className}`.trim()}
    >
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-200 pb-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Jejak Penalaran & Tool Agen
          </h2>
          <p className="mt-0.5 text-xs text-slate-600">
            Urutan kronologis eksekusi LangGraph, guardrail kuantitatif, dan
            keputusan HITL.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {runId && (
            <code className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[11px] text-slate-600">
              {runId.slice(0, 8)}
            </code>
          )}
          <span className="inline-flex items-center rounded-md border border-slate-200 bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
            {chronologicalLogs.length} langkah
          </span>
        </div>
      </div>

      {runStatus === "running" && (
        <div
          role="status"
          aria-live="polite"
          className="mt-3 flex items-center gap-2 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-medium text-blue-900"
        >
          <span
            aria-hidden="true"
            className="inline-block h-2.5 w-2.5 animate-spin rounded-full border-2 border-blue-700 border-t-transparent"
          />
          <span>Agen sedang memanggil tool geospasial dan menghitung estimasi...</span>
        </div>
      )}

      {chronologicalLogs.length === 0 ? (
        <div className="mt-4 rounded-lg border border-dashed border-slate-300 bg-slate-50 p-5 text-center text-xs text-slate-600">
          <p className="font-semibold text-slate-800">
            Belum ada log eksekusi agen
          </p>
          <p className="mt-1">
            Masukkan tujuan operasional di panel instruksi untuk memulai
            observasi NDVI, evaluasi ketidakpastian, dan perutean pembeli.
          </p>
        </div>
      ) : (
        <ol
          aria-label="Daftar langkah eksekusi agen secara kronologis"
          className="mt-4 space-y-3"
        >
          {chronologicalLogs.map((log, idx) => {
            const meta = STATUS_BADGE_META[log.status];
            return (
              <li
                key={`${log.step}-${log.timestamp}-${idx}`}
                className="rounded-lg border border-slate-200 bg-slate-50/70 p-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-slate-200 text-[11px] font-bold text-slate-800">
                      {idx + 1}
                    </span>
                    <span className="text-xs font-semibold text-slate-900">
                      {formatStepTitle(log.step)}
                    </span>
                    <code className="rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[11px] text-slate-700">
                      {log.step}
                    </code>
                  </div>

                  <div className="flex items-center gap-2">
                    <time
                      dateTime={log.timestamp}
                      className="text-[11px] text-slate-500"
                    >
                      {formatLogTimestamp(log.timestamp)}
                    </time>
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-semibold ${meta.badgeClass}`}
                    >
                      <span
                        aria-hidden="true"
                        className={`inline-block h-1.5 w-1.5 rounded-full ${meta.dotClass}`}
                      />
                      {meta.label}
                    </span>
                  </div>
                </div>

                <p className="mt-2 text-xs leading-relaxed text-slate-700">
                  {log.summary}
                </p>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
