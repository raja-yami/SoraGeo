"""Ukur bentuk kurva NDVI tanaman berumur pendek dari citra Sentinel-2 asli di wilayah pilot.

Pakai dari folder backend (sekitar 5 menit, tanpa database dan tanpa akun):
    pip install -r requirements-ingest.txt
    python scripts/calibrate_ndvi_template.py

Tiap piksel 10 m dibaca sepanjang musim kemarau, lalu dicari siklus tanam pendek: NDVI naik melewati
0,30, memuncak di atas 0,45, dan turun lagi dalam 25-50 hari. Median semua siklus itu yang menjadi
bentuk kurva di CROPS (app/quant/ndvi_forecast.py).

Yang belum bisa dipastikan dari citra saja: jenis tanamannya. Siklusnya cocok dengan bawang merah
(sekitar 60 hari) dan bukan padi (di atas 90 hari), tetapi belum dicek di lapangan.
"""

import sys
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from pathlib import Path
from typing import Any

import numpy as np
import rasterio
from scipy.optimize import curve_fit
from scipy.special import expit

sys.path.insert(0, str(Path(__file__).resolve().parent))
from ingest_ndvi import GDAL_ENV, ndvi_window, search_scenes  # noqa: E402

PILOT_BOUNDS = (108.955, -6.905, 109.060, -6.800)
START, END = date(2026, 6, 1), date(2026, 10, 30)
CANOPY_NDVI = 0.30
PEAK_NDVI = 0.45
BARE_NDVI = 0.25
CYCLE_DAYS = (25, 50)
MIN_CLEAR_DATES = 18
SMOOTH_DAYS = 7
# Potongan kurva yang dibandingkan, dihitung dari hari NDVI melewati CANOPY_NDVI.
BEFORE, AFTER = 35, 75


def read_stack() -> tuple[np.ndarray, np.ndarray]:
    """(hari sejak START, NDVI [tanggal, piksel]) dengan piksel berawan bernilai NaN."""

    def read(scene: dict[str, Any]) -> tuple[int, np.ndarray]:
        with rasterio.Env(**GDAL_ENV):
            ndvi, clear, _, _ = ndvi_window(scene, PILOT_BOUNDS)
        day = (date.fromisoformat(scene["properties"]["datetime"][:10]) - START).days
        return day, np.where(clear, ndvi, np.nan).astype("float32").ravel()

    with ThreadPoolExecutor(max_workers=6) as workers:
        scenes = sorted(workers.map(read, search_scenes(PILOT_BOUNDS, START, END)), key=lambda scene: scene[0])
    return np.array([day for day, _ in scenes]), np.stack([ndvi for _, ndvi in scenes])


def daily_series(days: np.ndarray, ndvi: np.ndarray) -> np.ndarray:
    """Isi hari tanpa citra dengan interpolasi, lalu haluskan. Piksel yang terlalu sering berawan dibuang."""
    grid = np.arange(days[-1] - 5)
    kernel = np.ones(SMOOTH_DAYS) / SMOOTH_DAYS
    edge = SMOOTH_DAYS // 2
    series = []
    for pixel in ndvi.T:
        seen = np.isfinite(pixel)
        if seen.sum() < MIN_CLEAR_DATES or pixel[seen].max() < PEAK_NDVI:
            continue
        padded = np.pad(np.interp(grid, days[seen], pixel[seen]), edge, mode="edge")
        series.append(np.convolve(padded, kernel, "valid"))
    return np.array(series)


def short_cycles(series: np.ndarray) -> np.ndarray:
    cycles = []
    for pixel in series:
        crossings = np.diff((pixel >= CANOPY_NDVI).astype(int))
        ends = np.flatnonzero(crossings == -1)
        for start in np.flatnonzero(crossings == 1):
            later = ends[ends > start]
            if not later.size or start < BEFORE or start + AFTER > len(pixel):
                continue
            end = later[0]
            if (
                CYCLE_DAYS[0] <= end - start <= CYCLE_DAYS[1]
                and pixel[start:end].max() >= PEAK_NDVI
                and pixel[start - 15 : start + 1].min() <= BARE_NDVI
                and pixel[end : end + 15].min() <= BARE_NDVI
            ):
                cycles.append(pixel[start - BEFORE : start + AFTER])
    return np.array(cycles)


def double_logistic(t, bare, amplitude, rise, rise_scale, decline, decline_scale):
    return bare + amplitude * (expit((t - rise) / rise_scale) - expit((t - decline) / decline_scale))


def main() -> None:
    days, ndvi = read_stack()
    cycles = short_cycles(daily_series(days, ndvi))
    print(f"{len(days)} citra, {ndvi.shape[1]} piksel, {len(cycles)} siklus pendek.")
    if not len(cycles):
        sys.exit("Tidak ada siklus yang memenuhi syarat.")

    t = np.arange(-BEFORE, AFTER)
    median = np.median(cycles, axis=0)
    fitted, _ = curve_fit(double_logistic, t, median, p0=[0.2, 0.4, 0, 4, 40, 5])
    bare, amplitude, rise, rise_scale, decline, decline_scale = fitted
    error = np.sqrt(np.mean((double_logistic(t, *fitted) - median) ** 2))
    print(f"NDVI lahan terbuka      {bare:.2f}")
    print(f"Tinggi kurva            {amplitude:.2f}")
    print(f"Lebar sisi naik         {rise_scale:.1f} hari")
    print(f"Lebar sisi turun        {decline_scale:.1f} hari")
    print(f"Titik tengah naik-turun {decline - rise:.0f} hari")
    print(f"Galat kurva (RMSE)      {error:.3f}")


if __name__ == "__main__":
    main()
