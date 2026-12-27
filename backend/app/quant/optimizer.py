"""Alokasi pasokan ke pembeli (scipy LP) dan rute kirim (OSRM, fallback Haversine x 1.3).

Program linear:

    maksimalkan  sum_j (harga_j - biaya_logistik_per_kg_j) * x_j
    dengan       sum_j x_j <= min(volume_ci_low_kg, kapasitas armada)
                 0 <= x_j <= permintaan mingguan pembeli j

Pasokan memakai batas bawah interval volume supaya koperasi tidak menjanjikan lebih dari yang
hampir pasti dipanen. Margin bersih = pendapatan - biaya logistik (sama dengan kontrak API).
Dengan satu sumber pasokan, LP ini setara knapsack pecahan. Bentuk LP dipertahankan supaya
kendala lain (beberapa petak, beberapa armada) bisa ditambah tanpa mengganti solver.

Tidak ada angka di modul ini yang berasal dari LLM.
"""

import logging
import math
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from typing import Any

import httpx
import numpy as np
from scipy.optimize import linprog

logger = logging.getLogger(__name__)

EARTH_RADIUS_KM = 6371.0088
ROAD_FACTOR = 1.3
OSRM = "osrm"
HAVERSINE_FALLBACK = "haversine_fallback"

LonLat = tuple[float, float]
HttpGet = Callable[..., httpx.Response]


@dataclass(frozen=True)
class LogisticsParams:
    """Asumsi biaya demo. Ganti dengan tarif angkutan koperasi bila sudah ada."""

    capacity_kg: float = 2_500  # Satu truk ringan roda empat (CDE) per pengiriman.
    handling_cost_per_kg: float = 150  # Sortir, karung, bongkar muat.
    freight_cost_per_kg_km: float = 15
    # Penawaran sedikit di bawah harga maksimum pembeli supaya mudah diterima tanpa tawar.
    negotiation_buffer_per_kg: int = 500
    min_allocation_kg: float = 50
    avg_speed_kmh: float = 30  # Estimasi durasi bila OSRM tidak tersedia.


@dataclass(frozen=True)
class Buyer:
    buyer_id: str
    name: str
    buyer_type: str
    lon: float
    lat: float
    demand_kg: float | None
    max_price_per_kg: float | None


@dataclass(frozen=True)
class DistributionPlan:
    allocations: list[dict[str, Any]]
    route_geojson: dict[str, Any] | None
    candidate_count: int
    eligible_count: int
    supply_kg: float
    distance_source: str


def haversine_km(a: LonLat, b: LonLat) -> float:
    """Jarak lingkaran besar antara dua titik [lon, lat] dalam km."""
    lon1, lat1, lon2, lat2 = map(math.radians, (*a, *b))
    h = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2
    return 2 * EARTH_RADIUS_KM * math.asin(math.sqrt(h))


def fallback_road_km(a: LonLat, b: LonLat) -> float:
    """Perkiraan jarak jalan bila OSRM tidak menjawab."""
    return haversine_km(a, b) * ROAD_FACTOR


class OsrmClient:
    """Klien kecil layanan OSRM. Semua kegagalan menghasilkan None, bukan exception."""

    def __init__(self, base_url: str, timeout: float = 5.0, http_get: HttpGet = httpx.get) -> None:
        self._base_url = base_url.rstrip("/")
        self._timeout = timeout
        self._http_get = http_get

    @property
    def enabled(self) -> bool:
        return bool(self._base_url)

    def distances_km(self, origin: LonLat, points: Sequence[LonLat]) -> list[float | None] | None:
        """Jarak jalan dari origin ke tiap titik. None di dalam daftar = titik tak terjangkau."""
        body = self._get("table", [origin, *points], {"sources": "0", "annotations": "distance"})
        if body is None:
            return None
        try:
            row = body["distances"][0][1:]
            if len(row) != len(points):
                raise ValueError("jumlah jarak tidak cocok")
            return [None if d is None else float(d) / 1000 for d in row]
        except (KeyError, IndexError, TypeError, ValueError):
            logger.warning("Jawaban table OSRM tidak dikenali.")
            return None

    def route(self, waypoints: Sequence[LonLat]) -> dict[str, Any] | None:
        body = self._get("route", waypoints, {"overview": "full", "geometries": "geojson"})
        if body is None:
            return None
        try:
            best = body["routes"][0]
            geometry = best["geometry"]
            if geometry["type"] != "LineString" or len(geometry["coordinates"]) < 2:
                raise ValueError("geometri bukan LineString")
            return {
                "coordinates": [[float(lon), float(lat)] for lon, lat in geometry["coordinates"]],
                "distance_km": float(best["distance"]) / 1000,
                "duration_min": float(best["duration"]) / 60,
            }
        except (KeyError, IndexError, TypeError, ValueError):
            logger.warning("Jawaban route OSRM tidak dikenali.")
            return None

    def _get(self, service: str, coords: Sequence[LonLat], params: dict[str, str]) -> dict | None:
        if not self.enabled:
            return None
        path = ";".join(f"{lon:.6f},{lat:.6f}" for lon, lat in coords)
        try:
            response = self._http_get(
                f"{self._base_url}/{service}/v1/driving/{path}",
                params=params,
                timeout=self._timeout,
                headers={"User-Agent": "SoraGeo/0.1 (Tech League 2026)"},
            )
            response.raise_for_status()
            body = response.json()
        except (httpx.HTTPError, ValueError) as exc:
            logger.warning("OSRM %s gagal (%s), memakai Haversine x %.1f.", service, type(exc).__name__, ROAD_FACTOR)
            return None
        if not isinstance(body, dict) or body.get("code") != "Ok":
            code = body.get("code") if isinstance(body, dict) else "?"
            logger.warning("OSRM %s membalas kode %s, memakai Haversine x %.1f.", service, code, ROAD_FACTOR)
            return None
        return body


def road_distances_km(
    origin: LonLat, points: Sequence[LonLat], osrm: OsrmClient | None
) -> tuple[list[float], str]:
    """Jarak jalan dari origin ke tiap titik, beserta sumbernya (osrm atau haversine_fallback)."""
    answered = osrm.distances_km(origin, points) if osrm and points else None
    if answered is None:
        return [fallback_road_km(origin, p) for p in points], HAVERSINE_FALLBACK
    distances = [fallback_road_km(origin, p) if d is None else d for d, p in zip(answered, points)]
    return distances, OSRM if all(d is not None for d in answered) else HAVERSINE_FALLBACK


def offer_price_per_kg(
    max_price: float | None,
    reference_price: float,
    market_max_price: float | None,
    buffer_per_kg: int,
) -> int | None:
    """Harga tawar: sedikit di bawah harga maksimum pembeli, tidak di bawah harga acuan pasar.

    None bila harga maksimum pembeli tidak diketahui atau di bawah harga acuan.
    """
    if max_price is None or max_price < reference_price:
        return None
    price = max(max_price - buffer_per_kg, reference_price)
    if market_max_price:
        price = min(price, max(market_max_price, reference_price))
    return int(price // 100 * 100)


def logistics_cost_per_kg(distance_km: float, params: LogisticsParams) -> float:
    return params.handling_cost_per_kg + params.freight_cost_per_kg_km * distance_km


def allocation_economics(
    allocated_kg: float, offer_price_per_kg: float, distance_km: float, params: LogisticsParams
) -> tuple[int, int]:
    """(est_logistics_cost, est_net_margin) dalam rupiah untuk satu alokasi."""
    cost = allocated_kg * logistics_cost_per_kg(distance_km, params)
    return round(cost), round(allocated_kg * offer_price_per_kg - cost)


def solve_allocation(supply_kg: float, unit_margins: Sequence[float], caps: Sequence[float]) -> np.ndarray:
    """Selesaikan LP alokasi. Mengembalikan kg per pembeli dengan urutan yang sama."""
    n = len(unit_margins)
    if n == 0 or supply_kg <= 0:
        return np.zeros(n)
    result = linprog(
        c=-np.asarray(unit_margins, dtype=float),
        A_ub=np.ones((1, n)),
        b_ub=[supply_kg],
        bounds=[(0, float(cap)) for cap in caps],
        method="highs",
    )
    if not result.success:
        raise RuntimeError(f"LP alokasi gagal: {result.message}")
    return np.clip(result.x, 0, None)


def plan_distribution(
    origin: LonLat,
    buyers: Sequence[Buyer],
    available_kg: float,
    reference_price: float,
    market_max_price: float | None,
    osrm: OsrmClient | None,
    params: LogisticsParams = LogisticsParams(),
) -> DistributionPlan:
    """Pilih pembeli, volume, dan harga dengan LP, lalu susun rute kirimnya."""
    supply_kg = max(0.0, min(available_kg, params.capacity_kg))
    raw_distances, distance_source = road_distances_km(origin, [(b.lon, b.lat) for b in buyers], osrm)

    eligible = []
    for buyer, raw_distance in zip(buyers, raw_distances):
        price = offer_price_per_kg(
            buyer.max_price_per_kg, reference_price, market_max_price, params.negotiation_buffer_per_kg
        )
        if price is None or not buyer.demand_kg or buyer.demand_kg <= 0:
            continue
        # Dibulatkan sebelum menghitung biaya, supaya hitung ulang di Gate 1 memberi angka yang sama.
        distance = round(raw_distance, 1)
        unit_margin = price - logistics_cost_per_kg(distance, params)
        if unit_margin > 0:
            eligible.append((buyer, distance, price, unit_margin))

    amounts = solve_allocation(supply_kg, [e[3] for e in eligible], [e[0].demand_kg for e in eligible])
    allocations = []
    for (buyer, distance, price, _), amount in zip(eligible, amounts):
        # Bulatkan ke bawah per 10 kg supaya total tidak melebihi pasokan.
        kg = int(math.floor(amount / 10 + 1e-9) * 10)
        if kg < params.min_allocation_kg:
            continue
        cost, margin = allocation_economics(kg, price, distance, params)
        allocations.append(
            {
                "buyer_id": buyer.buyer_id,
                "buyer_name": buyer.name,
                "buyer_type": buyer.buyer_type,
                "allocated_kg": kg,
                "offer_price_per_kg": price,
                "distance_km": distance,
                "est_logistics_cost": cost,
                "est_net_margin": margin,
            }
        )
    allocations.sort(key=lambda a: a["est_net_margin"], reverse=True)

    chosen = {a["buyer_id"] for a in allocations}
    stops = [(b.lon, b.lat) for b in buyers if b.buyer_id in chosen]
    return DistributionPlan(
        allocations=allocations,
        route_geojson=build_route(origin, stops, osrm, params) if stops else None,
        candidate_count=len(buyers),
        eligible_count=len(eligible),
        supply_kg=supply_kg,
        distance_source=distance_source,
    )


def order_stops(origin: LonLat, stops: Sequence[LonLat]) -> list[LonLat]:
    """Urutan kunjungan nearest-neighbor dari titik asal. Cukup untuk beberapa pembeli."""
    remaining, ordered, here = list(stops), [], origin
    while remaining:
        nearest = min(remaining, key=lambda p: haversine_km(here, p))
        remaining.remove(nearest)
        ordered.append(nearest)
        here = nearest
    return ordered


def build_route(
    origin: LonLat,
    stops: Sequence[LonLat],
    osrm: OsrmClient | None,
    params: LogisticsParams = LogisticsParams(),
) -> dict[str, Any]:
    """Rute multi-titik sebagai GeoJSON FeatureCollection berisi satu LineString."""
    waypoints = [origin, *order_stops(origin, stops)]
    routed = osrm.route(waypoints) if osrm else None
    if routed is not None:
        coordinates, distance_km, duration_min = routed["coordinates"], routed["distance_km"], routed["duration_min"]
        source = OSRM
    else:
        coordinates = [[round(lon, 6), round(lat, 6)] for lon, lat in waypoints]
        distance_km = sum(fallback_road_km(a, b) for a, b in zip(waypoints, waypoints[1:]))
        duration_min = distance_km / params.avg_speed_kmh * 60
        source = HAVERSINE_FALLBACK
    return {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "geometry": {"type": "LineString", "coordinates": coordinates},
                "properties": {
                    "total_distance_km": round(distance_km, 1),
                    "est_duration_min": round(duration_min),
                    "routing_source": source,
                },
            }
        ],
    }
