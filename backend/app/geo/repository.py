"""Query PostGIS yang dipakai bersama oleh routes_geo.py dan graf agen.

Koordinat selalu [longitude, latitude] (EPSG:4326). Kolom NUMERIC di-cast ke float8 di SQL
supaya JSON berisi angka, bukan string Decimal.
"""

from typing import Any, Literal, get_args

from psycopg_pool import ConnectionPool

from app.quant.ndvi_forecast import NdviObservation
from app.quant.optimizer import Buyer

BuyerType = Literal["warung", "katering", "restoran", "pasar"]
BUYER_TYPES: tuple[str, ...] = get_args(BuyerType)

# Pusat klaster pilot Wanasari-Bulakamba, dipakai untuk filter radius_km.
PILOT_CENTER = (109.0, -6.852)

_PLOT_SELECT = """
    SELECT p.id::text AS id, p.plot_code AS code, p.name, p.village, p.district, p.commodity,
           p.area_ha::float8 AS area_ha, p.is_noisy_demo,
           ST_AsGeoJSON(p.geom, 6)::json AS geometry,
           ST_X(ST_PointOnSurface(p.geom)) AS lon, ST_Y(ST_PointOnSurface(p.geom)) AS lat,
           n.ndvi::float8 AS latest_ndvi, n.obs_date AS latest_obs_date
    FROM plots p
    LEFT JOIN LATERAL (
        SELECT ndvi, obs_date FROM ndvi_timeseries
        WHERE plot_id = p.id ORDER BY (source = 'sentinel-2') DESC, obs_date DESC LIMIT 1
    ) n ON true
"""


class GeoRepository:
    def __init__(self, pool: ConnectionPool) -> None:
        self._pool = pool

    def plots(self) -> list[dict[str, Any]]:
        with self._pool.connection() as conn:
            return conn.execute(f"{_PLOT_SELECT} ORDER BY p.plot_code").fetchall()

    def plot(self, code: str) -> dict[str, Any] | None:
        with self._pool.connection() as conn:
            return conn.execute(f"{_PLOT_SELECT} WHERE p.plot_code = %s", (code,)).fetchone()

    def existing_plot_codes(self, codes: list[str]) -> set[str]:
        with self._pool.connection() as conn:
            rows = conn.execute("SELECT plot_code FROM plots WHERE plot_code = ANY(%s)", (codes,)).fetchall()
        return {row["plot_code"] for row in rows}

    def ndvi_observations(self, code: str) -> list[NdviObservation]:
        return self.ndvi_by_plot([code]).get(code, [])

    def ndvi_by_plot(self, codes: list[str] | None = None) -> dict[str, list[NdviObservation]]:
        """Satu sumber per petak: Sentinel-2 bila sudah ada, selain itu deret simulasi dari seed."""
        with self._pool.connection() as conn:
            rows = conn.execute(
                """
                SELECT plot_code, obs_date, ndvi::float8 AS ndvi, quality_flag, source
                FROM (
                    SELECT *, DENSE_RANK() OVER (
                        PARTITION BY plot_code ORDER BY (source = 'sentinel-2') DESC, source) AS source_rank
                    FROM ndvi_timeseries
                    WHERE %(codes)s::text[] IS NULL OR plot_code = ANY(%(codes)s::text[])
                ) ranked
                WHERE source_rank = 1
                ORDER BY plot_code, obs_date
                """,
                {"codes": codes},
            ).fetchall()
        series: dict[str, list[NdviObservation]] = {}
        for r in rows:
            series.setdefault(r["plot_code"], []).append(
                NdviObservation(r["obs_date"], r["ndvi"], r["quality_flag"], r["source"])
            )
        return series

    def buyer_rows(
        self, buyer_types: list[str] | None = None, radius_km: float | None = None
    ) -> list[dict[str, Any]]:
        with self._pool.connection() as conn:
            return conn.execute(
                """
                SELECT id::text AS id, osm_id, name, buyer_type, city,
                       demand_kg_per_week::float8 AS demand_kg_per_week,
                       max_price_per_kg::float8 AS max_price_per_kg,
                       contact_channel, contact_value, ST_X(geom) AS lon, ST_Y(geom) AS lat
                FROM buyers
                WHERE (%(types)s::text[] IS NULL OR buyer_type = ANY(%(types)s::text[]))
                  AND (%(radius_m)s::float8 IS NULL OR ST_DWithin(
                        geom::geography,
                        ST_SetSRID(ST_MakePoint(%(lon)s, %(lat)s), 4326)::geography,
                        %(radius_m)s::float8))
                ORDER BY buyer_code
                """,
                {
                    "types": buyer_types or None,
                    "radius_m": None if radius_km is None else radius_km * 1000,
                    "lon": PILOT_CENTER[0],
                    "lat": PILOT_CENTER[1],
                },
            ).fetchall()

    def buyers(self, buyer_types: list[str] | None = None) -> list[Buyer]:
        return [
            Buyer(
                buyer_id=r["id"],
                name=r["name"],
                buyer_type=r["buyer_type"],
                lon=r["lon"],
                lat=r["lat"],
                demand_kg=r["demand_kg_per_week"],
                max_price_per_kg=r["max_price_per_kg"],
            )
            for r in self.buyer_rows(buyer_types)
        ]

    def latest_market_price(self, commodity: str) -> dict[str, Any] | None:
        with self._pool.connection() as conn:
            return conn.execute(
                """
                SELECT commodity, region, source, price_per_kg::float8 AS price_per_kg,
                       price_min_per_kg::float8 AS price_min_per_kg,
                       price_max_per_kg::float8 AS price_max_per_kg,
                       is_fallback_cache, recorded_at
                FROM market_prices WHERE commodity = %s
                ORDER BY recorded_at DESC LIMIT 1
                """,
                (commodity,),
            ).fetchone()
