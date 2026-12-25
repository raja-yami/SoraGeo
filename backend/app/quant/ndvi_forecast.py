"""Prediksi tanggal panen dari deret NDVI, interval kepercayaan, dan guardrail ketidakpastian.

Model: template fenologi (shape-model fitting) untuk fase pertumbuhan sampai siap panen.

    NDVI(t) = H + r * (t - tau)

    H   = NDVI kanopi saat siap panen (parameter komoditas)
    r   = laju kenaikan NDVI per hari (parameter komoditas)
    tau = tanggal panen relatif terhadap observasi terakhir, satu-satunya parameter per petak

tau di-fit dengan scipy.optimize.curve_fit. Observasi berawan tetap dipakai dengan bobot lebih
kecil (sigma dua kali lipat), karena membuang semuanya menyisakan terlalu sedikit titik. Skala
galat diambil dari residu (absolute_sigma=False), jadi deret yang berderau otomatis menghasilkan
interval lebar. Setengah lebar interval 95% = t(0.975, n-1) * SE(tau).

Laju r sengaja tetap, bukan slope bebas per petak: dengan 16 observasi, slope bebas membuat
interval cepat melebar saat diekstrapolasi ke tanggal panen, sehingga petak sehat pun tidak lolos
ambang. Kalibrasi ulang CROPS bila data panen koperasi sudah tersedia.

Tidak ada angka di modul ini yang berasal dari LLM.
"""

import math
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date, timedelta

import numpy as np
from scipy import optimize, stats

UNCERTAINTY_THRESHOLD_DAYS = 3.0
CONFIDENCE_LEVEL = 0.95
MIN_OBSERVATIONS = 4

# Deviasi baku relatif per quality_flag (lihat CHECK di db/schema.sql). Bobot fit = 1 / sigma^2.
QUALITY_SIGMA = {"good": 1.0, "interpolated": 1.5, "cloudy": 2.0, "outlier": 4.0}


@dataclass(frozen=True)
class CropParams:
    ndvi_harvest_ready: float
    ndvi_growth_per_day: float
    yield_kg_per_ha: float
    # Koefisien variasi produktivitas antar musim, dipakai untuk interval volume.
    yield_cv: float


CROPS = {
    # Asumsi demo, kalibrasi ulang dengan data panen koperasi:
    # - H 0,75 dan r 0,0036/hari (0,018 per kunjungan Sentinel-2 lima harian, sesuai seed).
    # - Produktivitas 10.230 kg/ha: rata-rata Jawa Tengah 2023 (BPS).
    "bawang_merah": CropParams(
        ndvi_harvest_ready=0.75,
        ndvi_growth_per_day=0.0036,
        yield_kg_per_ha=10_230,
        yield_cv=0.08,
    ),
}


@dataclass(frozen=True)
class NdviObservation:
    obs_date: date
    ndvi: float
    quality_flag: str = "good"
    # Hanya untuk keterangan di log. Tidak memengaruhi perhitungan.
    source: str = "sentinel-2"


@dataclass(frozen=True)
class HarvestForecast:
    harvest_date: date
    # Setengah lebar interval 95% tanggal panen, dalam hari (tanda ± di UI).
    harvest_window_days: float
    volume_kg: int
    volume_ci_low_kg: int
    volume_ci_high_kg: int
    # 0..1, bernilai 0,5 tepat di ambang. Di atas 0,5 berarti tidak andal.
    uncertainty_score: float
    is_reliable: bool
    n_observations: int
    n_cloudy: int
    threshold_days: float

    @property
    def cloud_fraction(self) -> float:
        return self.n_cloudy / self.n_observations


class InsufficientNdviData(ValueError):
    """Observasi terlalu sedikit untuk menghitung interval kepercayaan."""


def forecast_harvest(
    observations: Iterable[NdviObservation],
    area_ha: float,
    commodity: str = "bawang_merah",
    threshold_days: float = UNCERTAINTY_THRESHOLD_DAYS,
) -> HarvestForecast:
    """Perkirakan tanggal dan volume panen satu petak, lalu nilai keandalannya.

    is_reliable bernilai True hanya bila setengah lebar interval 95% tanggal panen tidak
    melebihi threshold_days.
    """
    if commodity not in CROPS:
        raise ValueError(f"Komoditas {commodity!r} belum punya parameter model.")
    if area_ha <= 0:
        raise ValueError("Luas petak harus lebih dari 0 ha.")
    obs = sorted(observations, key=lambda o: o.obs_date)
    if len(obs) < MIN_OBSERVATIONS:
        raise InsufficientNdviData(f"Hanya {len(obs)} observasi NDVI, minimal {MIN_OBSERVATIONS}.")
    if any(not -1 <= o.ndvi <= 1 for o in obs):
        raise ValueError("Nilai NDVI harus di antara -1 dan 1.")

    crop = CROPS[commodity]
    harvest_ndvi, rate = crop.ndvi_harvest_ready, crop.ndvi_growth_per_day
    reference = obs[-1].obs_date
    days = np.array([(o.obs_date - reference).days for o in obs], dtype=float)
    ndvi = np.array([o.ndvi for o in obs], dtype=float)
    sigma = np.array([QUALITY_SIGMA.get(o.quality_flag, QUALITY_SIGMA["outlier"]) for o in obs])

    def template(t: np.ndarray, tau: float) -> np.ndarray:
        return harvest_ndvi + rate * (t - tau)

    # Model linear terhadap tau, jadi tebakan awal ini sudah solusinya. curve_fit tetap dipakai
    # karena memberi kovarians parameter yang diskalakan dengan residu.
    tau_start = float(np.average(days + (harvest_ndvi - ndvi) / rate, weights=1 / sigma**2))
    popt, pcov = optimize.curve_fit(template, days, ndvi, p0=[tau_start], sigma=sigma, absolute_sigma=False)
    tau = float(popt[0])
    dof = len(obs) - 1
    t_crit = float(stats.t.ppf(0.5 + CONFIDENCE_LEVEL / 2, dof))
    window = t_crit * math.sqrt(max(float(pcov[0, 0]), 0.0))

    weighted_residuals = (ndvi - template(days, tau)) / sigma
    residual_std = math.sqrt(float(np.sum(weighted_residuals**2)) / dof)

    volume = area_ha * crop.yield_kg_per_ha
    # Interval volume menggabungkan variasi produktivitas dan derau NDVI relatif terhadap H.
    halfwidth = t_crit * math.hypot(crop.yield_cv, residual_std / harvest_ndvi) * volume

    return HarvestForecast(
        harvest_date=reference + timedelta(days=round(tau)),
        harvest_window_days=round(window, 1),
        volume_kg=_round_kg(volume),
        volume_ci_low_kg=_round_kg(max(volume - halfwidth, 0.0)),
        volume_ci_high_kg=_round_kg(volume + halfwidth),
        uncertainty_score=round(window / (window + threshold_days), 2),
        is_reliable=window <= threshold_days,
        n_observations=len(obs),
        n_cloudy=sum(o.quality_flag == "cloudy" for o in obs),
        threshold_days=threshold_days,
    )


def _round_kg(value: float) -> int:
    """Bulatkan ke 10 kg terdekat. Presisi lebih tinggi menyesatkan untuk estimasi panen."""
    return int(round(value / 10) * 10)
