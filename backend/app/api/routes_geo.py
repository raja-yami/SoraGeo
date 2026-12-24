"""Router endpoint data geospasial dan referensi harga pasar."""

from fastapi import APIRouter

router = APIRouter(prefix="/api/geo", tags=["geo"])


@router.get("/plots")
def list_plots() -> dict:
    """Placeholder daftar poligon petak lahan koperasi (GeoJSON FeatureCollection)."""
    raise NotImplementedError("TODO: Implement GET /api/geo/plots.")


@router.get("/buyers")
def list_buyers(
    radius_km: float | None = None,
    buyer_type: str | None = None,
) -> dict:
    """Placeholder daftar POI pembeli dari PostGIS (GeoJSON FeatureCollection)."""
    raise NotImplementedError(
        f"TODO: Implement GET /api/geo/buyers (radius_km={radius_km}, buyer_type={buyer_type})."
    )


@router.get("/market-prices")
def get_market_prices(commodity: str = "bawang_merah") -> dict:
    """Placeholder harga acuan pasar komoditas terbaru (dengan fallback cache)."""
    raise NotImplementedError(
        f"TODO: Implement GET /api/geo/market-prices (commodity={commodity})."
    )
