"""Data geospasial dan harga acuan, langsung dari PostGIS (lihat docs/api-contract.md bagian 2)."""

from datetime import timedelta
from functools import lru_cache
from typing import Any

from fastapi import APIRouter, Query, Request

from app.api.deps import get_pool
from app.clock import WIB
from app.errors import ApiError
from app.geo.repository import BuyerType, GeoRepository
from app.quant.ndvi_forecast import (
    HarvestForecast,
    InsufficientNdviData,
    NdviObservation,
    fitted_ndvi,
    forecast_harvest,
)

router = APIRouter(prefix="/api/geo", tags=["geo"])

# Kurva digambar sampai beberapa hari setelah panen, supaya penurunannya terlihat.
CURVE_DAYS_AFTER_HARVEST = 5


@router.get("/plots")
def list_plots(request: Request) -> dict[str, Any]:
    """Poligon petak koperasi beserta NDVI terbaru dan perkiraan panen, sebagai GeoJSON FeatureCollection."""
    repo = GeoRepository(get_pool(request))
    rows, series = repo.plots(), repo.ndvi_by_plot()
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
                "est_harvest_date": _reliable_harvest_date(row, series.get(row["code"], [])),
            },
        }
        for row in rows
    )


@router.get("/plots/{plot_code}/ndvi")
def get_plot_ndvi(plot_code: str, request: Request) -> dict[str, Any]:
    """Pengamatan NDVI satu petak dan kurva hasil fit yang dipakai untuk memperkirakan panen."""
    repo = GeoRepository(get_pool(request))
    plot = repo.plot(plot_code.strip().upper())
    if plot is None:
        raise ApiError(404, "PLOT_NOT_FOUND", f"Petak {plot_code} tidak ditemukan.", {"plot_codes": [plot_code]})
    observations = repo.ndvi_observations(plot["code"])
    forecast = _forecast(tuple(observations), plot["area_ha"], plot["commodity"])
    curve = []
    if forecast is not None:
        first = observations[0].obs_date
        last = max(observations[-1].obs_date, forecast.harvest_date + timedelta(days=CURVE_DAYS_AFTER_HARVEST))
        curve = [
            {"date": day.isoformat(), "ndvi": fitted_ndvi(forecast, day, plot["commodity"])}
            for day in (first + timedelta(days=n) for n in range((last - first).days + 1))
        ]
    return {
        "plot_code": plot["code"],
        "source": observations[0].source if observations else None,
        "observations": [
            {"date": o.obs_date.isoformat(), "ndvi": o.ndvi, "quality_flag": o.quality_flag} for o in observations
        ],
        "curve": curve,
        "harvest_date": forecast.harvest_date.isoformat() if forecast else None,
        "harvest_window_days": forecast.harvest_window_days if forecast else None,
        "is_reliable": bool(forecast and forecast.is_reliable),
    }


@router.get("/buyers")
def list_buyers(
    request: Request,
    radius_km: float | None = Query(default=None, gt=0, le=200),
    buyer_type: BuyerType | None = None,
) -> dict[str, Any]:
    """Titik pembeli. radius_km dihitung dari pusat klaster pilot (PILOT_CENTER)."""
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


@lru_cache(maxsize=256)
def _forecast(observations: tuple[NdviObservation, ...], area_ha: float, commodity: str) -> HarvestForecast | None:
    """Prediksi yang sama dengan yang dipakai agen. Di-cache karena peta memintanya untuk semua petak."""
    try:
        return forecast_harvest(observations, area_ha, commodity)
    except InsufficientNdviData:
        return None


def _reliable_harvest_date(plot: dict[str, Any], observations: list[NdviObservation]) -> str | None:
    forecast = _forecast(tuple(observations), plot["area_ha"], plot["commodity"])
    return forecast.harvest_date.isoformat() if forecast and forecast.is_reliable else None


def _collection(features) -> dict[str, Any]:
    return {"type": "FeatureCollection", "features": list(features)}


def _number(value: float | None) -> float | int | None:
    """350.0 menjadi 350, supaya JSON sama dengan contoh kontrak."""
    if value is None:
        return None
    return int(value) if float(value).is_integer() else value
