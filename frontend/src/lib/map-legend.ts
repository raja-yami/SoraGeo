// Arti warna di peta. Dipakai peta, legenda, dan panel supaya selalu sama.
import type { BuyerType, PlotProperties } from "../types/contract";

export const NDVI_HARVEST_THRESHOLD = 0.68;

export type PlotStatus = "near_harvest" | "growing" | "cloudy";

export const PLOT_STATUS: Record<
  PlotStatus,
  { label: string; fill: string; line: string }
> = {
  near_harvest: { label: "Mendekati panen", fill: "#f59e0b", line: "#b45309" },
  growing: { label: "Masih tumbuh", fill: "#16a34a", line: "#15803d" },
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
  return plot.latest_ndvi < NDVI_HARVEST_THRESHOLD ? "near_harvest" : "growing";
}
