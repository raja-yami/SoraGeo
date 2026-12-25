"use client";

import { type FormEvent, useState } from "react";
import { mockPlotsGeoJson } from "../lib/mockData";
import type {
  CreateAgentRunRequest,
  PlotFeatureCollection,
  RunStatus,
} from "../types/contract";

export interface AgentInputProps {
  plots?: PlotFeatureCollection;
  selectedPlotCode?: string | null;
  onSelectPlotCode?: (plotCode: string | null) => void;
  onSubmitGoal?: (payload: CreateAgentRunRequest) => Promise<void> | void;
  runStatus?: RunStatus | null;
  isSubmitting?: boolean;
  initialGoal?: string;
  className?: string;
}

interface PresetPrompt {
  id: string;
  label: string;
  goal: string;
  plotCodes: string[];
}

const PRESET_PROMPTS: PresetPrompt[] = [
  {
    id: "healthy-klampok",
    label: "Panen & Margin Optimal (BRB-WNS-01)",
    goal: "Bawang merah kami di klaster Wanasari-Bulakamba siap panen kapan dan jual ke siapa dengan margin terbaik?",
    plotCodes: ["BRB-WNS-01"],
  },
  {
    id: "noisy-sidamulya",
    label: "Cek Petak Berawan / Guardrail (BRB-BLK-11)",
    goal: "Cek kesiapan panen dan tawarkan bawang merah dari petak BRB-BLK-11.",
    plotCodes: ["BRB-BLK-11"],
  },
];

// Komponen input tujuan operasional koperasi dalam bahasa natural.
export function AgentInput({
  plots = mockPlotsGeoJson,
  selectedPlotCode = null,
  onSelectPlotCode,
  onSubmitGoal,
  runStatus = null,
  isSubmitting = false,
  initialGoal = "",
  className = "",
}: AgentInputProps = {}) {
  const [goal, setGoal] = useState(initialGoal);
  const [selectedPlotCodes, setSelectedPlotCodes] = useState<string[]>([]);
  const [showPlotPicker, setShowPlotPicker] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [internalSubmitting, setInternalSubmitting] = useState(false);

  const isRunning =
    runStatus === "running" || isSubmitting || internalSubmitting;

  function togglePlotCode(code: string): void {
    if (isRunning) {
      return;
    }
    setSelectedPlotCodes((prev) => {
      const exists = prev.includes(code);
      const next = exists
        ? prev.filter((item) => item !== code)
        : [...prev, code];
      return next;
    });
    onSelectPlotCode?.(code);
  }

  function applyPreset(preset: PresetPrompt): void {
    if (isRunning) {
      return;
    }
    setGoal(preset.goal);
    setSelectedPlotCodes(preset.plotCodes);
    setValidationError(null);
    if (preset.plotCodes[0]) {
      onSelectPlotCode?.(preset.plotCodes[0]);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (isRunning) {
      return;
    }

    const trimmedGoal = goal.trim();
    if (trimmedGoal.length === 0) {
      setValidationError(
        "Masukkan tujuan operasional koperasi terlebih dahulu sebelum menjalankan agen.",
      );
      return;
    }

    setValidationError(null);
    const payload: CreateAgentRunRequest = {
      goal: trimmedGoal,
      ...(selectedPlotCodes.length > 0
        ? { plot_codes: selectedPlotCodes }
        : {}),
    };

    if (!onSubmitGoal) {
      return;
    }

    setInternalSubmitting(true);
    try {
      await onSubmitGoal(payload);
    } finally {
      setInternalSubmitting(false);
    }
  }

  const canSyncMapPlot =
    Boolean(selectedPlotCode) &&
    !selectedPlotCodes.includes(selectedPlotCode ?? "");

  return (
    <section
      aria-label="Input tujuan agen"
      className={`rounded-xl border border-slate-200 bg-white p-4 text-slate-800 shadow-sm sm:p-5 ${className}`.trim()}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Instruksi Agen Koperasi
          </h2>
          <p className="mt-0.5 text-xs text-slate-600">
            Rumuskan target panen dan distribusi bawang merah klaster Wanasari &
            Bulakamba dalam bahasa natural.
          </p>
        </div>
        {isRunning && (
          <span
            role="status"
            aria-live="polite"
            className="inline-flex items-center gap-1.5 rounded-md border border-blue-300 bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-800"
          >
            <span
              aria-hidden="true"
              className="inline-block h-2 w-2 animate-pulse rounded-full bg-blue-600"
            />
            Agen Berjalan
          </span>
        )}
      </div>

      <form onSubmit={(event) => void handleSubmit(event)} className="mt-3.5 space-y-3">
        <div>
          <label
            htmlFor="agent-goal-textarea"
            className="block text-xs font-semibold text-slate-800"
          >
            Tujuan Operasional (Goal)
          </label>
          <textarea
            id="agent-goal-textarea"
            rows={3}
            value={goal}
            onChange={(event) => {
              setGoal(event.target.value);
              if (validationError) {
                setValidationError(null);
              }
            }}
            disabled={isRunning}
            placeholder="Contoh: Bawang merah kami di klaster Wanasari-Bulakamba siap panen kapan dan jual ke siapa dengan margin terbaik?"
            className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-emerald-700 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500"
          />
        </div>

        {/* Contoh cepat skenario Brebes */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-medium text-slate-500">
            Contoh cepat:
          </span>
          {PRESET_PROMPTS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              disabled={isRunning}
              onClick={() => applyPreset(preset)}
              className="min-h-8 cursor-pointer rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 transition-colors hover:border-slate-300 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {preset.label}
            </button>
          ))}
        </div>

        {/* Pemilih cepat petak lahan (opsional) */}
        <div className="rounded-lg border border-slate-200 bg-slate-50/80 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs">
              <span className="font-semibold text-slate-800">
                Filter Petak Lahan (opsional)
              </span>
              <span className="ml-1.5 text-slate-600">
                {selectedPlotCodes.length === 0
                  ? "Otomatis (agen memilih petak paling siap panen)"
                  : `${selectedPlotCodes.length} petak dipilih: ${selectedPlotCodes.join(", ")}`}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {canSyncMapPlot && selectedPlotCode && (
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() => togglePlotCode(selectedPlotCode)}
                  className="min-h-8 cursor-pointer rounded-md border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-800 transition-colors hover:bg-emerald-100 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  + Tambah petak peta ({selectedPlotCode})
                </button>
              )}

              {selectedPlotCodes.length > 0 && (
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() => setSelectedPlotCodes([])}
                  className="min-h-8 cursor-pointer rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-slate-600 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Reset Otomatis
                </button>
              )}

              <button
                type="button"
                aria-expanded={showPlotPicker}
                onClick={() => setShowPlotPicker((prev) => !prev)}
                className="min-h-8 cursor-pointer rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-slate-600"
              >
                {showPlotPicker
                  ? "Tutup Daftar Petak"
                  : `Pilih Petak (${plots.features.length})`}
              </button>
            </div>
          </div>

          {showPlotPicker && (
            <div
              role="group"
              aria-label="Daftar petak pilot Brebes"
              className="mt-3 grid max-h-56 grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2"
            >
              {plots.features.map((feature) => {
                const plot = feature.properties;
                const isChecked = selectedPlotCodes.includes(plot.code);
                const isMapFocused = selectedPlotCode === plot.code;

                return (
                  <button
                    key={plot.code}
                    type="button"
                    aria-pressed={isChecked}
                    disabled={isRunning}
                    onClick={() => togglePlotCode(plot.code)}
                    className={`flex min-h-11 cursor-pointer items-start justify-between gap-2 rounded-lg border p-2.5 text-left text-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-emerald-700 disabled:cursor-not-allowed disabled:opacity-60 ${
                      isChecked
                        ? "border-emerald-600 bg-emerald-50/90 text-slate-900"
                        : isMapFocused
                          ? "border-slate-400 bg-white text-slate-900"
                          : "border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50"
                    }`}
                  >
                    <div>
                      <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                        <span>{plot.code}</span>
                        {isChecked && (
                          <span className="rounded bg-emerald-700 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                            Dipilih
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-[11px] text-slate-600">
                        {plot.name} · {plot.village}
                      </p>
                    </div>

                    <div className="shrink-0 text-right">
                      <span
                        className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                          plot.is_noisy_demo
                            ? "bg-rose-100 text-rose-800"
                            : plot.latest_ndvi < 0.68
                              ? "bg-amber-100 text-amber-900"
                              : "bg-emerald-100 text-emerald-800"
                        }`}
                      >
                        {plot.is_noisy_demo
                          ? "Noisy"
                          : `NDVI ${plot.latest_ndvi.toFixed(2)}`}
                      </span>
                      <p className="mt-0.5 text-[10px] text-slate-500">
                        {plot.area_ha.toFixed(2)} ha
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {validationError && (
          <div
            role="alert"
            className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-900"
          >
            {validationError}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <p className="text-[11px] text-slate-500">
            Komoditas aktif: <strong className="text-slate-700">Bawang Merah</strong>{" "}
            (Brebes: Wanasari & Bulakamba)
          </p>

          <button
            type="submit"
            disabled={isRunning}
            className="inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-lg bg-emerald-700 px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-800 active:bg-emerald-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600"
          >
            {isRunning ? (
              <>
                <span
                  aria-hidden="true"
                  className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-slate-500 border-t-transparent"
                />
                <span>Menjalankan Analisis Agen...</span>
              </>
            ) : (
              <span>Jalankan Analisis Agen</span>
            )}
          </button>
        </div>
      </form>
    </section>
  );
}
