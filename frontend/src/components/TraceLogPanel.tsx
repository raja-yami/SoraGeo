// Log langkah agen, supaya pengurus koperasi tahu dari mana angkanya berasal.
import { formatTime } from "../lib/format";
import type { TraceLogItem, TraceLogStatus } from "../types/contract";

const STEP_LABELS: Record<string, string> = {
  fetch_ndvi_timeseries: "Mengambil data NDVI",
  predict_harvest_stats: "Menghitung perkiraan panen",
  match_buyers_and_route: "Mencocokkan pembeli dan rute",
  dispatch_offers_gate_1: "Memproses penawaran",
  process_buyer_replies: "Mengumpulkan balasan pembeli",
  confirm_order_gate_2: "Keputusan akhir pesanan",
};

const STATUS: Record<TraceLogStatus, { dot: string; label: string }> = {
  ok: { dot: "bg-emerald-600", label: "Berhasil" },
  warning: { dot: "bg-amber-500", label: "Perlu perhatian" },
  error: { dot: "bg-red-600", label: "Gagal" },
};

export function TraceLogPanel({ logs }: { logs: TraceLogItem[] }) {
  if (logs.length === 0) return null;
  return (
    <details open className="group border-t border-slate-300 pt-5">
      <summary className="cursor-pointer text-lg font-semibold">
        Log agen, {logs.length} langkah
      </summary>
      <ol className="mt-4">
        {logs.map((log, index) => (
          <li
            key={`${log.step}-${index}`}
            className="relative pb-5 pl-6 last:pb-0"
          >
            {index < logs.length - 1 && (
              <span
                aria-hidden="true"
                className="absolute top-3 bottom-[-0.375rem] left-[0.3125rem] w-px bg-slate-300"
              />
            )}
            <span
              aria-hidden="true"
              className={`absolute top-1.5 left-0 size-[0.6875rem] rounded-full ${STATUS[log.status].dot}`}
            />
            <div className="flex items-baseline justify-between gap-4">
              <p className="font-medium">
                {STEP_LABELS[log.step] ?? log.step.replaceAll("_", " ")}
                {log.status !== "ok" && (
                  <span className="font-normal text-slate-700">
                    {" "}
                    ({STATUS[log.status].label.toLowerCase()})
                  </span>
                )}
              </p>
              <time
                dateTime={log.timestamp}
                className="shrink-0 text-sm text-slate-600 tabular-nums"
              >
                {formatTime(log.timestamp)}
              </time>
            </div>
            <p className="mt-0.5 text-sm break-words text-slate-700">
              {log.step === "dispatch_offers_gate_1"
                ? log.summary.replace(/Penawaran dikirim ke (\d+) pembeli/g, "$1 penawaran dibuat")
                : log.summary}
            </p>
          </li>
        ))}
      </ol>
    </details>
  );
}
