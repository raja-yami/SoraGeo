"use client";

// Tujuan operasional koperasi dalam bahasa sehari-hari, plus petak yang dimaksud.
import { type FormEvent, useMemo } from "react";
import {
  formatCommodity,
  formatDate,
  formatDecimal,
  formatRupiah,
} from "../lib/format";
import { countPlotStatus, PLOT_STATUS, plotStatus } from "../lib/map-legend";
import type {
  MarketPriceResponse,
  PlotFeatureCollection,
  PlotProperties,
} from "../types/contract";
import { validHarvestDate } from "../lib/decision";
import { NdviChart } from "./NdviChart";
import { primaryButton, textInput } from "./ui";

const DEFAULT_GOAL =
  "Kapan bawang merah ini siap panen, dan ke siapa sebaiknya dijual?";
const GOAL_MAX_LENGTH = 500;

interface AgentInputProps {
  plots: PlotFeatureCollection;
  loadingPlots: boolean;
  price: MarketPriceResponse | null;
  goal: string | null;
  onGoalChange: (goal: string | null) => void;
  plotCode: string | null;
  onPlotChange: (plotCode: string | null) => void;
  busy: boolean;
  onSubmit: (effectiveGoal: string) => void;
}

export function AgentInput({
  plots,
  loadingPlots,
  price,
  goal,
  onGoalChange,
  plotCode,
  onPlotChange,
  busy,
  onSubmit,
}: AgentInputProps) {
  const villages = useMemo(() => groupByVillage(plots), [plots]);
  const plot = plots.features.find(
    ({ properties }) => properties.code === plotCode,
  )?.properties;

  const effectiveGoal = goal === null ? DEFAULT_GOAL : goal.trim();
  const length = Array.from(effectiveGoal).length;
  const invalidGoal = length < 3 || length > GOAL_MAX_LENGTH;
  function submit(event: FormEvent) {
    event.preventDefault();
    if (!busy && !invalidGoal) onSubmit(effectiveGoal);
  }

  return (
    <form onSubmit={submit}>
      <h2 className="text-2xl font-semibold text-balance">
        Cari pembeli sebelum panen
      </h2>
      <p className="mt-2 text-slate-700">
        Pilih petak di peta atau dari daftar. Agen memperkirakan tanggal panen
        dan memilih pembeli. Penawaran baru dikirim setelah kamu setujui.
      </p>

      <label htmlFor="plot" className="mt-6 block font-medium">
        Petak
      </label>
      <select
        id="plot"
        value={plotCode ?? ""}
        onChange={(event) => onPlotChange(event.target.value || null)}
        className={`${textInput} mt-1.5 min-h-11`}
      >
        <option value="">Biar agen yang memilih</option>
        {villages.map(([village, items]) => (
          <optgroup key={village} label={`Desa ${village}`}>
            {items.map((item) => (
              <option key={item.code} value={item.code}>
                {item.name}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      {loadingPlots ? (
        <p role="status" className="mt-3 text-sm text-slate-700">
          Memuat petak…
        </p>
      ) : plot ? (
        <PlotSummary plot={plot} />
      ) : (
        <PlotCounts plots={plots} />
      )}

      <label className="mt-5 flex min-h-11 items-center gap-2 font-medium">
        <input type="checkbox" className="size-5 accent-bawang-700"
          checked={goal !== null}
          onChange={(event) => onGoalChange(event.target.checked ? "" : null)}
        />
        Gunakan arahan khusus (opsional)
      </label>
      {goal === null ? (
        <p className="text-slate-700">Tujuan bawaan: {DEFAULT_GOAL}</p>
      ) : (
        <>
          <label htmlFor="goal">Tujuan khusus</label>
          <textarea
            id="goal"
            rows={3}
            required
            aria-invalid={invalidGoal}
            aria-describedby={invalidGoal ? "goal-error" : undefined}
            value={goal}
            onChange={(event) => onGoalChange(event.target.value)}
            className={`${textInput} mt-1.5`}
          />
          {invalidGoal && (
            <p id="goal-error" role="alert" className="mt-1 text-sm text-red-800">
              Isi tujuan minimal 3 karakter dan maksimal 500 setelah spasi di awal dan akhir dihapus.
            </p>
          )}
        </>
      )}

      <button
        type="submit"
        disabled={busy || invalidGoal}
        className={`${primaryButton} mt-5 w-full`}
      >
        Jalankan agen
      </button>

      {plot && <div className="mt-5"><NdviChart plotCode={plot.code} /></div>}
      {price && <PriceReference price={price} />}
    </form>
  );
}

function PlotCounts({ plots }: { plots: PlotFeatureCollection }) {
  if (plots.features.length === 0) return null;
  return (
    <ul className="mt-3 space-y-1.5 text-sm">
      {countPlotStatus(plots).map(([status, count]) => (
        <li key={status} className="flex items-center gap-2.5">
          <span
            aria-hidden="true"
            className="size-3 rounded-xs"
            style={{ backgroundColor: PLOT_STATUS[status].fill }}
          />
          {count} petak {PLOT_STATUS[status].label.toLowerCase()}
        </li>
      ))}
    </ul>
  );
}

function PlotSummary({ plot }: { plot: PlotProperties }) {
  const status = PLOT_STATUS[plotStatus(plot)];
  return (
    <div className="mt-3 rounded-md border border-slate-300 p-3.5">
      <p className="font-medium">{plot.name}</p>
      <p className="text-sm text-slate-700">{plot.code}</p>
      <p className="mt-1 text-sm font-semibold" style={{ color: status.line }}>
        {status.label}
      </p>
      <p className="mt-0.5">
        {validHarvestDate(plot.est_harvest_date) ? (
          <>
            Perkiraan panen{" "}
            <strong className="font-semibold">
              {formatDate(plot.est_harvest_date)}
            </strong>
          </>
        ) : (
          "Periksa kondisi petak sebelum membuat penawaran."
        )}
      </p>
      <p className="mt-0.5 text-sm text-slate-700">
        Luas {formatDecimal(plot.area_ha, 2)} ha, data terakhir{" "}
        {formatDate(plot.latest_obs_date)}
      </p>
    </div>
  );
}

function PriceReference({ price }: { price: MarketPriceResponse }) {
  const { min, max } = price.price_range;
  const position = ((price.reference_price_per_kg - min) / (max - min)) * 100;
  return (
    <section
      aria-label={`Harga acuan ${formatCommodity(price.commodity)}`}
      className="mt-8 border-t border-slate-300 pt-5 text-sm"
    >
      <div className="flex items-baseline justify-between gap-4">
        <h3 className="text-base font-semibold">
          Harga acuan {formatCommodity(price.commodity)}
        </h3>
        <p className="shrink-0 text-base font-semibold tabular-nums">
          {formatRupiah(price.reference_price_per_kg)}
        </p>
      </div>
      <div aria-hidden="true" className="relative mt-3 h-2 rounded-full bg-bawang-100">
        <span
          className="absolute top-1/2 size-4 -translate-1/2 rounded-full border-2 border-white bg-bawang-700 shadow-sm"
          style={{ left: `${position}%` }}
        />
      </div>
      <div className="mt-2 flex justify-between tabular-nums">
        <span>
          <span className="sr-only">Terendah </span>
          {formatRupiah(min)}
        </span>
        <span>
          <span className="sr-only">Tertinggi </span>
          {formatRupiah(max)}
        </span>
      </div>
      <p className="mt-2 text-slate-700">
        Per kg, dicatat {formatDate(price.recorded_at)}. Sumber {price.source}.
      </p>
    </section>
  );
}

function groupByVillage(
  plots: PlotFeatureCollection,
): [string, PlotProperties[]][] {
  const groups = new Map<string, PlotProperties[]>();
  for (const { properties } of plots.features) {
    const items = groups.get(properties.village) ?? [];
    items.push(properties);
    groups.set(properties.village, items);
  }
  return [...groups];
}
