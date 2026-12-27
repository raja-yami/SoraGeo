"""Prediksi tanggal panen dari deret NDVI, interval kepercayaan, dan guardrail ketidakpastian.

Model: template fenologi double logistic, yaitu NDVI naik di fase vegetatif, mendatar saat umbi
terbentuk, lalu turun ketika daun menguning dan rebah menjelang panen.

    NDVI(d) = B + A * (1 / (1 + exp(-(d - d_naik) / k_naik)) - 1 / (1 + exp(-(d - d_turun) / k_turun)))

    d   = umur tanaman, hari setelah tanam (HST)
    B   = NDVI lahan terbuka, d_naik/k_naik/d_turun/k_turun = bentuk kurva (parameter komoditas)
    A   = tinggi kurva, beda tiap petak karena kerapatan tajuk berbeda
    tau = tanggal panen relatif terhadap observasi terakhir, jadi d = t - tau + umur_panen

Per petak hanya A dan tau yang di-fit, dengan scipy.optimize.curve_fit. Observasi berawan tetap
dipakai dengan bobot lebih kecil (sigma dua kali lipat), karena membuang semuanya menyisakan
terlalu sedikit titik. Skala galat diambil dari residu (absolute_sigma=False), jadi deret yang
berderau otomatis menghasilkan interval lebar. Setengah lebar interval 95% = t(0.975, n-2) * SE(tau).

Interval ini hanya memuat ketidakpastian letak kurva. Umur panen dianggap tetap, padahal di lapangan
berkisar 55-65 HST, jadi kalibrasi ulang CROPS bila catatan tanam dan panen koperasi sudah tersedia.

Tidak ada angka di modul ini yang berasal dari LLM.
"""

import math
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date, timedelta

import numpy as np
from scipy import optimize, special, stats

UNCERTAINTY_THRESHOLD_DAYS = 3.0
CONFIDENCE_LEVEL = 0.95
MIN_OBSERVATIONS = 4

# Deviasi baku relatif per quality_flag (lihat CHECK di db/schema.sql). Bobot fit = 1 / sigma^2.
QUALITY_SIGMA = {"good": 1.0, "interpolated": 1.5, "cloudy": 2.0, "outlier": 4.0}


# Tajuk lebih rendah dari ini belum bisa dibedakan dari lahan terbuka.
MIN_AMPLITUDE = 0.1
MAX_AMPLITUDE = 0.8


@dataclass(frozen=True)
class CropParams:
    # Umur dalam hari setelah tanam (HST).
    harvest_age_days: float
    ndvi_bare_soil: float
    rise_age_days: float
    rise_scale_days: float
    decline_age_days: float
    decline_scale_days: float
    yield_kg_per_ha: float
    # Koefisien variasi produktivitas antar musim, dipakai untuk interval volume.
    yield_cv: float


CROPS = {
    # - Umur panen 60 HST: Bima Brebes (J. Hort. Indonesia 16(3):174-180, 2025).
    # - Bentuk kurva: median 5.584 siklus tanam pendek di citra Sentinel-2 Wanasari-Bulakamba,
    #   Juni-Oktober 2026 (scripts/calibrate_ndvi_template.py). Jarak titik tengah naik ke titik
    #   tengah turun 29 hari. Letaknya disejajarkan dengan fase pematangan umbi 51-60 HST
    #   (BPTP Kalimantan Barat, 2019). Jenis tanamannya belum dicek di lapangan.
    # - Produktivitas 10.230 kg/ha: rata-rata Jawa Tengah 2023 (BPS).
    # - yield_cv masih asumsi.
    "bawang_merah": CropParams(
        harvest_age_days=60,
        ndvi_bare_soil=0.18,
        rise_age_days=26,
        rise_scale_days=5.9,
        decline_age_days=55,
        decline_scale_days=5.0,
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
    # Tinggi kurva NDVI hasil fit. Dipakai untuk menggambar kurvanya, bukan untuk keputusan.
    canopy_amplitude: float

    @property
    def cloud_fraction(self) -> float:
        return self.n_cloudy / self.n_observations


class InsufficientNdviData(ValueError):
    """Deret NDVI tidak cukup untuk menghitung interval kepercayaan."""


def canopy_curve(age_days: np.ndarray | float, crop: CropParams) -> np.ndarray | float:
    """Bentuk template tanpa satuan: 0 = lahan terbuka, mendekati 1 = tajuk paling hijau."""
    rise = special.expit((age_days - crop.rise_age_days) / crop.rise_scale_days)
    decline = special.expit((age_days - crop.decline_age_days) / crop.decline_scale_days)
    return rise - decline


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
    reference = obs[-1].obs_date
    days = np.array([(o.obs_date - reference).days for o in obs], dtype=float)
    ndvi = np.array([o.ndvi for o in obs], dtype=float)
    sigma = np.array([QUALITY_SIGMA.get(o.quality_flag, QUALITY_SIGMA["outlier"]) for o in obs])

    def template(t: np.ndarray, tau: float, amplitude: float) -> np.ndarray:
        return crop.ndvi_bare_soil + amplitude * canopy_curve(t - tau + crop.harvest_age_days, crop)

    try:
        popt, pcov = optimize.curve_fit(
            template,
            days,
            ndvi,
            p0=_starting_point(days, ndvi, sigma, crop),
            sigma=sigma,
            absolute_sigma=False,
            bounds=([days[0], 0.0], [crop.harvest_age_days, MAX_AMPLITUDE]),
        )
    except RuntimeError as exc:
        raise InsufficientNdviData("Pola NDVI tidak cocok dengan kurva tumbuh tanaman.") from exc
    tau, amplitude = float(popt[0]), float(popt[1])
    if amplitude < MIN_AMPLITUDE or not np.all(np.isfinite(pcov)):
        raise InsufficientNdviData("Tajuk tanaman belum terbaca di deret NDVI.")
    dof = len(obs) - 2
    t_crit = float(stats.t.ppf(0.5 + CONFIDENCE_LEVEL / 2, dof))
    window = t_crit * math.sqrt(max(float(pcov[0, 0]), 0.0))

    weighted_residuals = (ndvi - template(days, tau, amplitude)) / sigma
    residual_std = math.sqrt(float(np.sum(weighted_residuals**2)) / dof)

    volume = area_ha * crop.yield_kg_per_ha
    # Interval volume menggabungkan variasi produktivitas dan derau NDVI relatif terhadap tinggi kurva.
    halfwidth = t_crit * math.hypot(crop.yield_cv, residual_std / amplitude) * volume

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
        canopy_amplitude=amplitude,
    )


def fitted_ndvi(forecast: HarvestForecast, day: date, commodity: str = "bawang_merah") -> float:
    """Nilai kurva hasil fit pada satu tanggal, termasuk tanggal yang belum terjadi."""
    crop = CROPS[commodity]
    age_days = (day - forecast.harvest_date).days + crop.harvest_age_days
    return round(crop.ndvi_bare_soil + forecast.canopy_amplitude * float(canopy_curve(age_days, crop)), 3)


def _starting_point(days: np.ndarray, ndvi: np.ndarray, sigma: np.ndarray, crop: CropParams) -> tuple[float, float]:
    """Tebakan awal (tau, A) dari pencarian per hari, supaya fit tidak berhenti di minimum lokal."""
    taus = np.arange(days[0] + 0.5, crop.harvest_age_days)
    curves = canopy_curve(days - taus[:, None] + crop.harvest_age_days, crop)
    height, weights = ndvi - crop.ndvi_bare_soil, 1 / sigma**2
    # Untuk tau tertentu modelnya linear terhadap A, jadi A terbaiknya langsung dihitung.
    amplitudes = np.clip((curves * height) @ weights / (curves**2 @ weights), 0.01, MAX_AMPLITUDE - 0.01)
    errors = (height - amplitudes[:, None] * curves) ** 2 @ weights
    best = int(np.argmin(errors))
    return float(taus[best]), float(amplitudes[best])


def _round_kg(value: float) -> int:
    """Bulatkan ke 10 kg terdekat. Presisi lebih tinggi menyesatkan untuk estimasi panen."""
    return int(round(value / 10) * 10)
