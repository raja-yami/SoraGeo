"""Salinan Python dari db/seed.sql, untuk tes yang tidak memakai database.

test_routes_geo.py membandingkan salinan ini dengan isi database hasil seed.sql, jadi kalau
seed.sql berubah, tes itu yang pertama gagal.
"""

import math
from datetime import date, timedelta

from app.quant.ndvi_forecast import NdviObservation
from app.quant.optimizer import Buyer

# code: (id, nama, kecamatan, desa, luas_ha, is_noisy_demo, ndvi_terakhir, tanggal_terakhir, [lon_min, lat_max, lon_max, lat_min])
_PLOTS = {
    "BRB-WNS-01": ("101", "Petak Klampok Utara 1", "Wanasari", "Klampok", 1.25, False, 0.642, date(2026, 12, 20), (108.9912, -6.8825, 108.9935, -6.8842)),
    "BRB-WNS-02": ("102", "Petak Klampok Timur 2", "Wanasari", "Klampok", 1.18, False, 0.724, date(2026, 12, 20), (108.9942, -6.8821, 108.9965, -6.8838)),
    "BRB-WNS-03": ("103", "Petak Klampok Tengah 3", "Wanasari", "Klampok", 1.05, False, 0.695, date(2026, 12, 20), (108.9914, -6.8852, 108.9937, -6.8869)),
    "BRB-WNS-04": ("104", "Petak Klampok Selatan 4", "Wanasari", "Klampok", 1.32, False, 0.618, date(2026, 12, 20), (108.9946, -6.8854, 108.9968, -6.8872)),
    "BRB-WNS-05": ("105", "Petak Sawojajar Utara 1", "Wanasari", "Sawojajar", 1.4, False, 0.756, date(2026, 12, 20), (109.0005, -6.8798, 109.0029, -6.8816)),
    "BRB-WNS-06": ("106", "Petak Sawojajar Timur 2", "Wanasari", "Sawojajar", 1.12, False, 0.654, date(2026, 12, 20), (109.0038, -6.8804, 109.0061, -6.8822)),
    "BRB-WNS-07": ("107", "Petak Sawojajar Tengah 3", "Wanasari", "Sawojajar", 0.98, False, 0.712, date(2026, 12, 20), (109.0008, -6.8832, 109.0032, -6.885)),
    "BRB-WNS-08": ("108", "Petak Sawojajar Selatan 4", "Wanasari", "Sawojajar", 1.22, False, 0.631, date(2026, 12, 20), (109.0041, -6.8838, 109.0065, -6.8856)),
    "BRB-BLK-09": ("109", "Petak Sidamulya Utara 1", "Bulakamba", "Sidamulya", 1.3, False, 0.741, date(2026, 12, 20), (108.9825, -6.8842, 108.9849, -6.886)),
    "BRB-BLK-10": ("110", "Petak Sidamulya Timur 2", "Bulakamba", "Sidamulya", 1.15, False, 0.688, date(2026, 12, 20), (108.9858, -6.8846, 108.9882, -6.8864)),
    "BRB-BLK-11": ("111", "Petak Sidamulya Selatan (Noisy)", "Bulakamba", "Sidamulya", 0.95, True, 0.415, date(2026, 12, 19), (108.9828, -6.8874, 108.9852, -6.8892)),
    "BRB-BLK-12": ("112", "Petak Sidamulya Barat (Noisy)", "Bulakamba", "Sidamulya", 1.02, True, 0.392, date(2026, 12, 18), (108.9792, -6.8868, 108.9816, -6.8886)),
}

PLOTS = {
    code: {
        "id": f"11111111-1111-4111-8111-111111111{suffix}",
        "code": code,
        "name": name,
        "district": district,
        "village": village,
        "commodity": "bawang_merah",
        "area_ha": area,
        "is_noisy_demo": noisy,
        "latest_ndvi": latest,
        "latest_obs_date": last.isoformat(),
        "lon": (bbox[0] + bbox[2]) / 2,
        "lat": (bbox[1] + bbox[3]) / 2,
        "ring": [[bbox[0], bbox[1]], [bbox[2], bbox[1]], [bbox[2], bbox[3]], [bbox[0], bbox[3]], [bbox[0], bbox[1]]],
    }
    for code, (suffix, name, district, village, area, noisy, latest, last, bbox) in _PLOTS.items()
}

BUYERS = [
    Buyer("22222222-2222-4222-8222-222222222201", "RM Sate Blengong & Katering Brebes", "restoran", 109.0421, -6.8732, 350, 34500),
    Buyer("22222222-2222-4222-8222-222222222202", "Katering Bahari Tegal", "katering", 109.1255, -6.8694, 500, 34500),
    Buyer("22222222-2222-4222-8222-222222222203", "Warung Makan Kupat Glabed Wanasari", "warung", 109.0265, -6.8796, 120, 33500),
    Buyer("22222222-2222-4222-8222-222222222204", "Pasar Induk Brebes", "pasar", 109.0518, -6.8758, 800, 32800),
    Buyer("22222222-2222-4222-8222-222222222205", "Warung Pantura Sumurpanggang", "warung", 109.1082, -6.8745, 180, 33800),
    Buyer("22222222-2222-4222-8222-222222222206", "RM Sari Bahari Alun-Alun Tegal", "restoran", 109.1398, -6.8672, 280, 34800),
    Buyer("22222222-2222-4222-8222-222222222207", "Katering Dapur Bulakamba", "katering", 108.9635, -6.8705, 250, 34000),
    Buyer("22222222-2222-4222-8222-222222222208", "Pasar Induk Trayeman Slawi", "pasar", 109.1376, -6.9894, 600, 33200),
]

MARKET_PRICE = {
    "commodity": "bawang_merah",
    "region": "Brebes - Wanasari/Bulakamba",
    "reference_price_per_kg": 32000,
    "price_range": {"min": 29500, "max": 35000},
    "source": "PIHPS / Panel Harga Pangan (Cached Snapshot)",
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
    plot = PLOTS[code]
    last = date.fromisoformat(plot["latest_obs_date"])
    noisy = plot["is_noisy_demo"]
    amplitude = 0.12 if noisy else 0.015
    series = []
    for i in range(16):
        noise = 0 if i == 15 else amplitude * math.sin(i * 2.1 + len(code) + int(code[-2:]))
        value = max(0.05, min(0.95, round(plot["latest_ndvi"] - (15 - i) * 0.018 + noise, 3)))
        flag = "cloudy" if noisy and i % 3 != 2 and i < 15 else "good"
        series.append(NdviObservation(last - timedelta(days=(15 - i) * 5), value, flag))
    return series
