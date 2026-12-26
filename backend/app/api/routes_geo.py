"""Data geospasial dan harga acuan, langsung dari PostGIS (lihat docs/api-contract.md bagian 2)."""

from typing import Any

from fastapi import APIRouter, Query, Request

from app.api.deps import get_pool
from app.clock import WIB
from app.errors import ApiError
from app.geo.repository import BuyerType, GeoRepository

router = APIRouter(prefix="/api/geo", tags=["geo"])


@router.get("/plots")
def list_plots(request: Request) -> dict[str, Any]:
    """Poligon petak koperasi beserta NDVI terbaru, sebagai GeoJSON FeatureCollection."""
    rows = GeoRepository(get_pool(request)).plots()
    return _collection(
        {
            "type": "Feature",
            "geometry": row["geometry"],
            "properties": {
                "id": row["id"],
                "code": row["code"],
                "name": row["name"],
                "village": row["village"],
                "district": row["district"],
                "commodity": row["commodity"],
                "area_ha": row["area_ha"],
                "latest_ndvi": row["latest_ndvi"],
                "latest_obs_date": row["latest_obs_date"].isoformat() if row["latest_obs_date"] else None,
                "is_noisy_demo": row["is_noisy_demo"],
            },
        }
        for row in rows
    )


@router.get("/buyers")
def list_buyers(
    request: Request,
    radius_km: float | None = Query(default=None, gt=0, le=200),
    buyer_type: BuyerType | None = None,
) -> dict[str, Any]:
    """Titik pembeli. radius_km dihitung dari pusat klaster pilot [108.995, -6.885]."""
    rows = GeoRepository(get_pool(request)).buyer_rows([buyer_type] if buyer_type else None, radius_km)
    return _collection(
        {
            "type": "Feature",
            "geometry": {"type": "Point", "coordinates": [row["lon"], row["lat"]]},
            "properties": {
                "id": row["id"],
                "osm_id": row["osm_id"],
                "name": row["name"],
                "buyer_type": row["buyer_type"],
                "city": row["city"],
                "demand_kg_per_week": _number(row["demand_kg_per_week"]),
                "max_price_per_kg": _number(row["max_price_per_kg"]),
                "contact_channel": row["contact_channel"],
                "contact_value": row["contact_value"],
            },
        }
        for row in rows
    )


@router.get("/market-prices")
def get_market_prices(
    request: Request, commodity: str = Query(default="bawang_merah", min_length=1, max_length=50)
) -> dict[str, Any]:
    """Harga acuan terbaru dari tabel market_prices (sementara data contoh dari seed)."""
    row = GeoRepository(get_pool(request)).latest_market_price(commodity)
    if row is None:
        raise ApiError(
            404, "MARKET_PRICE_NOT_FOUND", f"Belum ada harga acuan untuk {commodity}.", {"commodity": commodity}
        )
    reference = round(row["price_per_kg"])
    return {
        "commodity": row["commodity"],
        "region": row["region"],
        "reference_price_per_kg": reference,
        "price_range": {
            "min": round(row["price_min_per_kg"] or reference),
            "max": round(row["price_max_per_kg"] or reference),
        },
        "source": row["source"],
        "recorded_at": row["recorded_at"].astimezone(WIB).isoformat(),
        "is_fallback_cache": row["is_fallback_cache"],
    }


def _collection(features) -> dict[str, Any]:
    return {"type": "FeatureCollection", "features": list(features)}


def _number(value: float | None) -> float | int | None:
    """350.0 menjadi 350, supaya JSON sama dengan contoh kontrak."""
    if value is None:
        return None
    return int(value) if float(value).is_integer() else value
