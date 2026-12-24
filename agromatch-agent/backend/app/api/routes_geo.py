"""Router endpoint data geospasial dan referensi harga pasar."""

from fastapi import APIRouter

router = APIRouter(tags=["geo"])


@router.get("/plots")
def list_plots() -> list[dict]:
    """Placeholder daftar poligon petak lahan koperasi dari PostGIS."""
    raise NotImplementedError("TODO: Implement GET /plots.")


@router.get("/buyers")
def list_buyers() -> list[dict]:
    """Placeholder daftar POI pembeli dari PostGIS."""
    raise NotImplementedError("TODO: Implement GET /buyers.")


@router.get("/market-prices")
def list_market_prices() -> list[dict]:
    """Placeholder daftar harga acuan pasar komoditas."""
    raise NotImplementedError("TODO: Implement GET /market-prices.")
