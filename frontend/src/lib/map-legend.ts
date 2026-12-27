// Arti warna di peta. Dipakai peta, legenda, dan panel supaya selalu sama.
import type {
  BuyerType,
  PlotFeatureCollection,
  PlotProperties,
} from "../types/contract";
import { daysUntil } from "./format";

const NEAR_HARVEST_DAYS = 10;

export type PlotStatus = "near_harvest" | "growing" | "past_harvest" | "cloudy";

export const PLOT_STATUS: Record<
  PlotStatus,
  { label: string; fill: string; line: string }
> = {
  near_harvest: {
    label: `Panen dalam ${NEAR_HARVEST_DAYS} hari`,
    fill: "#f59e0b",
    line: "#b45309",
  },
  growing: { label: "Masih tumbuh", fill: "#16a34a", line: "#15803d" },
  past_harvest: {
    label: "Tanggal panen sudah lewat",
    fill: "#64748b",
    line: "#475569",
  },
  cloudy: { label: "Perlu cek lapangan", fill: "#dc2626", line: "#b91c1c" },
};

export const BUYER_TYPE: Record<BuyerType, { label: string; color: string }> = {
  restoran: { label: "Restoran", color: "#2563eb" },
  katering: { label: "Katering", color: "#7c3aed" },
  warung: { label: "Warung", color: "#0d9488" },
  pasar: { label: "Pasar", color: "#ea580c" },
};

export function plotStatus(plot: PlotProperties): PlotStatus {
  if (plot.is_noisy_demo) return "cloudy";
  // Tanpa tanggal panen berarti tanamannya masih terlalu muda untuk diperkirakan.
  if (!plot.est_harvest_date) return "growing";
  const days = daysUntil(plot.est_harvest_date);
  if (days < 0) return "past_harvest";
  return days <= NEAR_HARVEST_DAYS ? "near_harvest" : "growing";
}

// Status yang benar-benar ada di peta, supaya legenda tidak memuat warna yang tidak dipakai.
export function countPlotStatus(
  plots: PlotFeatureCollection,
): [PlotStatus, number][] {
  return (Object.keys(PLOT_STATUS) as PlotStatus[])
    .map((status): [PlotStatus, number] => [
      status,
      plots.features.filter(({ properties }) => plotStatus(properties) === status)
        .length,
    ])
    .filter(([, count]) => count > 0);
}
