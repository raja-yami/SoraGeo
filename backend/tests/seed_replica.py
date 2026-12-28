"""Salinan Python dari db/seed.sql, untuk tes yang tidak memakai database.

test_routes_geo.py membandingkan salinan ini dengan isi database hasil seed.sql, jadi kalau
seed.sql berubah, tes itu yang pertama gagal.
"""

import json
import math
from datetime import date, timedelta
from pathlib import Path

from app.quant.ndvi_forecast import NdviObservation
from app.quant.optimizer import Buyer

# Petak di seed.sql sama dengan petak contoh yang dipakai server tiruan (mini_app.py).
_DEMO = json.loads((Path(__file__).parent / "fixtures" / "demo.json").read_text(encoding="utf-8"))


def _plot(feature: dict) -> dict:
    ring = feature["geometry"]["coordinates"][0]
    corners = ring[:-1]
    return {
        **feature["properties"],
        "lon": sum(lon for lon, _ in corners) / len(corners),
        "lat": sum(lat for _, lat in corners) / len(corners),
        "ring": ring,
    }


PLOTS = {f["properties"]["code"]: _plot(f) for f in _DEMO["plots"]["features"]}

# Umur tanaman (HST) dan tinggi kurva pada pengamatan terakhir, sama dengan bagian 1b seed.sql.
SEASON = {
    "BRB-WNS-01": (44, 0.38),
    "BRB-WNS-02": (52, 0.36),
    "BRB-WNS-03": (38, 0.35),
    "BRB-WNS-04": (32, 0.40),
    "BRB-WNS-05": (56, 0.34),
    "BRB-WNS-06": (34, 0.37),
    "BRB-WNS-07": (50, 0.39),
    "BRB-WNS-08": (32, 0.42),
    "BRB-BLK-09": (54, 0.36),
    "BRB-BLK-10": (33, 0.40),
    "BRB-BLK-11": (42, 0.36),
    "BRB-BLK-12": (38, 0.34),
}

BUYERS = [
    Buyer("22222222-2222-4222-8222-222222222201", "RM Sate Blengong & Katering Brebes (simulasi)", "restoran", 109.0421, -6.8732, 350, 34500),
    Buyer("22222222-2222-4222-8222-222222222202", "Katering Bahari Tegal (simulasi)", "katering", 109.1255, -6.8694, 500, 34500),
    Buyer("22222222-2222-4222-8222-222222222203", "Warung Makan Kupat Glabed Wanasari (simulasi)", "warung", 109.0265, -6.8796, 120, 33500),
    Buyer("22222222-2222-4222-8222-222222222204", "Pasar Induk Brebes (simulasi)", "pasar", 109.0518, -6.8758, 800, 32800),
    Buyer("22222222-2222-4222-8222-222222222205", "Warung Pantura Sumurpanggang (simulasi)", "warung", 109.1082, -6.8745, 180, 33800),
    Buyer("22222222-2222-4222-8222-222222222206", "RM Sari Bahari Alun-Alun Tegal (simulasi)", "restoran", 109.1398, -6.8672, 280, 34800),
    Buyer("22222222-2222-4222-8222-222222222207", "Katering Dapur Bulakamba (simulasi)", "katering", 108.9635, -6.8705, 250, 34000),
    Buyer("22222222-2222-4222-8222-222222222208", "Pasar Induk Trayeman Slawi (simulasi)", "pasar", 109.1376, -6.9894, 600, 33200),
]

MARKET_PRICE = {
    "commodity": "bawang_merah",
    "region": "Brebes - Wanasari/Bulakamba",
    "reference_price_per_kg": 32000,
    "price_range": {"min": 29500, "max": 35000},
    "source": "data contoh",
    "is_fallback_cache": True,
}


class FakeRepo:
    """Pengganti GeoRepository untuk tes graf dan planner tanpa database."""

    def plots(self) -> list[dict]:
        return [dict(p) for p in PLOTS.values()]

    def plot(self, code: str) -> dict | None:
        return dict(PLOTS[code]) if code in PLOTS else None

    def ndvi_observations(self, code: str) -> list[NdviObservation]:
        return ndvi_series(code)

    def buyers(self, buyer_types: list[str] | None = None) -> list[Buyer]:
        return [b for b in BUYERS if not buyer_types or b.buyer_type in buyer_types]

    def latest_market_price(self, commodity: str) -> dict | None:
        if commodity != MARKET_PRICE["commodity"]:
            return None
        return {
            "commodity": commodity,
            "region": MARKET_PRICE["region"],
            "source": MARKET_PRICE["source"],
            "price_per_kg": float(MARKET_PRICE["reference_price_per_kg"]),
            "price_min_per_kg": float(MARKET_PRICE["price_range"]["min"]),
            "price_max_per_kg": float(MARKET_PRICE["price_range"]["max"]),
            "is_fallback_cache": True,
        }


def ndvi_series(code: str) -> list[NdviObservation]:
    """Rumus yang sama dengan bagian 1b seed.sql: 16 observasi lima harian."""
    plot, (age_days, amplitude) = PLOTS[code], SEASON[code]
    last = date.fromisoformat(plot["latest_obs_date"])
    noisy = plot["is_noisy_demo"]
    series = []
    for i in range(16):
        age = age_days - (15 - i) * 5
        canopy = 1 / (1 + math.exp(-(age - 26) / 5.9)) - 1 / (1 + math.exp(-(age - 55) / 5.0))
        noise = (0.12 if noisy else 0.02) * math.sin(i * 2.1 + len(code) + int(code[-2:]))
        value = max(0.05, min(0.95, round(0.18 + amplitude * canopy + noise, 3)))
        flag = "cloudy" if noisy and i % 3 != 2 and i < 15 else "good"
        series.append(NdviObservation(last - timedelta(days=(15 - i) * 5), value, flag, "simulasi"))
    return series
