"use client";

// Dari mana tanggal panen berasal: pengamatan NDVI satu petak dan kurva hasil fit.
import { type PointerEvent, useEffect, useState } from "react";
import { validHarvestDate } from "../lib/decision";
import { getPlotNdvi } from "../lib/api";
import {
  DAY_MS,
  formatDate,
  formatDecimal,
  formatShortDate,
} from "../lib/format";
import type { PlotNdviResponse } from "../types/contract";

const MIN_TOP = 0.7;
const GRID = [0.2, 0.4, 0.6];
const HOVER_DAYS = 2;

interface NdviChartProps {
  plotCode: string;
  // Tanggal panen yang disimpan bersama penjualan. Kalau data petaknya sudah berubah sejak itu,
  // grafik disembunyikan supaya tidak bertentangan dengan tanggal yang tertulis di atasnya.
  expectedHarvestDate?: string;
}

export function NdviChart({ plotCode, expectedHarvestDate }: NdviChartProps) {
  const [data, setData] = useState<PlotNdviResponse | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    setData(null);
    setFailed(false);
    getPlotNdvi(plotCode)
      .then((response) => active && setData(response))
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
    };
  }, [plotCode]);

  if (failed) {
    return (
      <p className="text-sm text-slate-700">
        Grafik NDVI belum bisa dimuat. Perkiraan panennya tidak terpengaruh.
      </p>
    );
  }
  if (!data) {
    return (
      <div role="status">
        <span className="sr-only">Memuat grafik NDVI…</span>
        <div className="h-44 rounded-md bg-slate-200 motion-safe:animate-pulse" />
      </div>
    );
  }
  if (data.observations.length === 0) return null;
  if (
    expectedHarvestDate &&
    data.harvest_date !== expectedHarvestDate.slice(0, 10)
  ) {
    return null;
  }
  return <Plot data={data} />;
}

function Plot({ data }: { data: PlotNdviResponse }) {
  const [hoverDate, setHoverDate] = useState<number | null>(null);
  const observations = data.observations.filter(item => validHarvestDate(item.date));
  if (!observations.length) return null;
  const curve = (data.curve ?? []).filter(item => validHarvestDate(item.date));

  const points = observations.map((item) => ({
    ...item,
    time: Date.parse(item.date),
  }));
  const line = curve.map((item) => ({ ...item, time: Date.parse(item.date) }));
  const harvest = validHarvestDate(data.harvest_date) ? Date.parse(data.harvest_date) : null;
  const days = data.harvest_window_days ?? 0;
  const margin = Number.isFinite(days) && days > 0 ? days * DAY_MS : 0;
  // A short or missing fitted curve must not truncate the forecast interval.
  const start = Math.min(points[0].time, line[0]?.time ?? Infinity,
    harvest === null ? Infinity : harvest - margin);
  const lastSeen = points[points.length - 1].time;
  const end = Math.max(start + DAY_MS, lastSeen, line.at(-1)?.time ?? lastSeen,
    harvest === null ? lastSeen : harvest + margin);
  const top = Math.max(
    MIN_TOP,
    ...[...points, ...line].map(({ ndvi }) => Math.ceil(ndvi * 10) / 10),
  );

  const x = (time: number) => ((time - start) / (end - start)) * 100;
  const y = (ndvi: number) => (1 - Math.max(0, ndvi) / top) * 100;
  const path = (items: typeof line) =>
    items
      .map(({ time, ndvi }, index) => `${index ? "L" : "M"}${x(time)},${y(ndvi)}`)
      .join("");

  const bandLeft = harvest === null ? null : x(harvest - margin);
  const bandRight = harvest === null ? null : x(harvest + margin);

  const hover = hoverDate === null ? null : readingAt(hoverDate);
  function readingAt(time: number) {
    const near = points.reduce((best, item) =>
      Math.abs(item.time - time) < Math.abs(best.time - time) ? item : best,
    );
    if (Math.abs(near.time - time) <= HOVER_DAYS * DAY_MS) {
      return {
        ...near,
        label: near.quality_flag === "cloudy" ? "Berawan" : "Pengamatan",
      };
    }
    const onCurve = line.find((item) => Math.abs(item.time - time) <= DAY_MS / 2);
    return onCurve
      ? { ...onCurve, label: onCurve.time > lastSeen ? "Perkiraan" : "Kurva" }
      : null;
  }

  function track(event: PointerEvent<HTMLDivElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    const share = (event.clientX - box.left) / box.width;
    setHoverDate(start + Math.min(1, Math.max(0, share)) * (end - start));
  }

  const hasCloudy = points.some((item) => item.quality_flag === "cloudy");

  return (
    <figure>
      <figcaption className="flex flex-wrap items-baseline justify-between gap-x-4">
        <span className="font-medium">Kehijauan daun (NDVI)</span>
        <span className="text-sm text-slate-700">
          {data.source === "sentinel-2" ? "Citra Sentinel-2" : "Data simulasi"}
        </span>
      </figcaption>

      <div aria-hidden="true" className="mt-2 pb-5 pl-7 text-xs text-slate-700 tabular-nums">
        <div
          className="relative h-32 touch-pan-y border-b border-slate-400"
          onPointerMove={track}
          onPointerDown={track}
          onPointerLeave={() => setHoverDate(null)}
        >
          {GRID.map((value) => (
            <div
              key={value}
              className="absolute inset-x-0 border-t border-slate-200"
              style={{ top: `${y(value)}%` }}
            >
              <span className="absolute right-full -translate-y-1/2 pr-2">
                {formatDecimal(value)}
              </span>
            </div>
          ))}

          {harvest !== null && bandLeft !== null && bandRight !== null && (
            <>
              <div
                className={`absolute inset-y-0 rounded-sm ${data.is_reliable ? "bg-emerald-200" : "bg-red-200"}`}
                style={{ left: `${bandLeft}%`, width: `${bandRight - bandLeft}%` }}
              />
              <span
                className={`absolute top-0 max-w-1/2 font-medium text-slate-900 ${
                  bandLeft >= 50 ? "-translate-x-full pr-1.5 text-right" : "pl-1.5"
                }`}
                style={{ left: `${bandLeft}%` }}
              >
                {data.is_reliable
                  ? `Panen ${formatShortDate(data.harvest_date as string)}`
                  : `${formatShortDate(data.harvest_date as string)} ±${formatDecimal(data.harvest_window_days ?? 0)} hari`}
              </span>
            </>
          )}

          <svg
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            className="absolute inset-0 size-full overflow-visible fill-none stroke-emerald-700 stroke-2"
          >
            <path
              d={path(line.filter(({ time }) => time <= lastSeen))}
              vectorEffect="non-scaling-stroke"
            />
            <path
              d={path(line.filter(({ time }) => time >= lastSeen))}
              strokeDasharray="5 4"
              vectorEffect="non-scaling-stroke"
            />
          </svg>

          {points.map((item) => (
            <span
              key={item.date}
              className={`absolute size-2 -translate-1/2 rounded-full ${
                item.quality_flag === "cloudy"
                  ? "border-[1.5px] border-slate-500 bg-white"
                  : "bg-emerald-700"
              }`}
              style={{ left: `${x(item.time)}%`, top: `${y(item.ndvi)}%` }}
            />
          ))}

          {monthStarts(start, end).map((time) => (
            <span
              key={time}
              className="absolute top-full h-1.5 border-l border-slate-400"
              style={{ left: `${x(time)}%` }}
            >
              <span className={`absolute top-1.5 whitespace-nowrap ${x(time) > 90 ? "right-0" : "left-0 -translate-x-1/2"}`}>
                {formatShortDate(new Date(time).toISOString())}
              </span>
            </span>
          ))}

          {hover && (
            <div
              className="pointer-events-none absolute inset-y-0 border-l border-slate-900"
              style={{ left: `${x(hover.time)}%` }}
            >
              <div
                className={`absolute bottom-1 rounded-sm bg-slate-900 px-2 py-1 whitespace-nowrap text-white ${
                  x(hover.time) > 50 ? "right-1.5" : "left-1.5"
                }`}
              >
                <span className="font-semibold">
                  {formatDecimal(hover.ndvi, 2)}
                </span>{" "}
                {hover.label}, {formatShortDate(hover.date)}
              </div>
            </div>
          )}
        </div>
      </div>

      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-slate-700">
        <li className="flex items-center gap-1.5">
          <span aria-hidden="true" className="size-2 rounded-full bg-emerald-700" />
          Pengamatan
        </li>
        {hasCloudy && (
          <li className="flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="size-2 rounded-full border-[1.5px] border-slate-500 bg-white"
            />
            Berawan
          </li>
        )}
        {line.length > 0 && (
          <li className="flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="w-5 border-t-2 border-dashed border-emerald-700"
            />
            Perkiraan
          </li>
        )}
      </ul>

      <details className="mt-2 text-sm text-slate-700">
        <summary className="cursor-pointer">Lihat angkanya</summary>
        <table className="mt-2 w-full tabular-nums">
          <thead className="border-b border-slate-300 text-left text-slate-900">
            <tr>
              <th className="py-1 font-medium">Tanggal</th>
              <th className="py-1 font-medium">NDVI</th>
              <th className="py-1 font-medium">Kondisi</th>
            </tr>
          </thead>
          <tbody>
            {points.map((item) => (
              <tr key={item.date}>
                <td className="py-0.5">{formatDate(item.date)}</td>
                <td>{formatDecimal(item.ndvi, 2)}</td>
                <td>{item.quality_flag === "cloudy" ? "Berawan" : "Cerah"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}

// Tanggal 1 tiap bulan di antara dua waktu, untuk label sumbu.
function monthStarts(start: number, end: number): number[] {
  const first = new Date(start);
  const starts: number[] = [];
  for (let offset = 1; ; offset += 1) {
    const time = Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + offset, 1);
    if (time > end) return starts;
    starts.push(time);
  }
}
