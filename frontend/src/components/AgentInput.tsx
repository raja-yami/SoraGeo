"use client";

// Tujuan operasional koperasi dalam bahasa sehari-hari, plus petak yang dimaksud.
import { type FormEvent, useMemo } from "react";
import {
  formatCommodity,
  formatDate,
  formatDecimal,
  formatRupiah,
} from "../lib/format";
import {
  NDVI_HARVEST_THRESHOLD,
  PLOT_STATUS,
  type PlotStatus,
  plotStatus,
} from "../lib/map-legend";
import type {
  MarketPriceResponse,
  PlotFeatureCollection,
  PlotProperties,
} from "../types/contract";
import { primaryButton, textInput } from "./ui";

const GOAL_MAX_LENGTH = 500;

interface AgentInputProps {
  plots: PlotFeatureCollection;
  price: MarketPriceResponse | null;
  goal: string;
  onGoalChange: (goal: string) => void;
  plotCode: string | null;
  onPlotChange: (plotCode: string | null) => void;
  busy: boolean;
  onSubmit: () => void;
}

export function AgentInput({
  plots,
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

  function submit(event: FormEvent) {
    event.preventDefault();
    if (goal.trim()) onSubmit();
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
                {item.code}, {item.name}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      {plot ? <PlotSummary plot={plot} /> : <PlotCounts plots={plots} />}

      <label htmlFor="goal" className="mt-5 block font-medium">
        Tujuan
      </label>
      <textarea
        id="goal"
        rows={3}
        required
        maxLength={GOAL_MAX_LENGTH}
        value={goal}
        onChange={(event) => onGoalChange(event.target.value)}
        className={`${textInput} mt-1.5`}
      />

      <button
        type="submit"
        disabled={busy || !goal.trim()}
        className={`${primaryButton} mt-5 w-full`}
      >
        Jalankan agen
      </button>

      {price && <PriceReference price={price} />}
    </form>
  );
}

function PlotCounts({ plots }: { plots: PlotFeatureCollection }) {
  if (plots.features.length === 0) return null;
  return (
    <ul className="mt-3 space-y-1.5 text-sm">
      {(Object.keys(PLOT_STATUS) as PlotStatus[]).map((status) => (
        <li key={status} className="flex items-center gap-2.5">
          <span
            aria-hidden="true"
            className="size-3 rounded-xs"
            style={{ backgroundColor: PLOT_STATUS[status].fill }}
          />
          {
            plots.features.filter(
              ({ properties }) => plotStatus(properties) === status,
            ).length
          }{" "}
          petak {PLOT_STATUS[status].label.toLowerCase()}
        </li>
      ))}
    </ul>
  );
}

function PlotSummary({ plot }: { plot: PlotProperties }) {
  const status = PLOT_STATUS[plotStatus(plot)];
  return (
    <div className="mt-3 rounded-md bg-slate-100 p-3.5 text-sm">
      <div className="flex items-baseline justify-between gap-4">
        <p className="font-semibold" style={{ color: status.line }}>
          {status.label}
        </p>
        <p className="tabular-nums">
          NDVI {formatDecimal(plot.latest_ndvi, 2)}
        </p>
      </div>
      <div aria-hidden="true" className="relative mt-2 h-2 rounded-full bg-slate-300">
        <div
          className="h-full rounded-full"
          style={{
            width: `${plot.latest_ndvi * 100}%`,
            backgroundColor: status.fill,
          }}
        />
        <div
          className="absolute -inset-y-1 w-0.5 bg-slate-900"
          style={{ left: `${NDVI_HARVEST_THRESHOLD * 100}%` }}
        />
      </div>
      <p className="mt-2 text-slate-700">
        {plot.is_noisy_demo
          ? "Citranya banyak tertutup awan, jadi penawarannya bisa ditahan."
          : `Garis tegak adalah batas mendekati panen, NDVI ${formatDecimal(NDVI_HARVEST_THRESHOLD, 2)}.`}{" "}
        Luas {formatDecimal(plot.area_ha, 2)} ha, citra{" "}
        {formatDate(plot.latest_obs_date)}.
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
