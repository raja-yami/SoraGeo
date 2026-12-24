"""Kumpulan definisi tool Gemini Function Calling (NDVI, OSM, prices, routing, webhook)."""


def fetch_ndvi_forecast(plot_id: str) -> dict:
    """Placeholder tool untuk mengambil hasil estimasi & interval prediksi NDVI."""
    raise NotImplementedError("TODO: Implement fetch_ndvi_forecast tool.")


def query_osm_buyers(commodity: str) -> list[dict]:
    """Placeholder tool untuk mencari kandidat pembeli dari data POI OSM/PostGIS."""
    raise NotImplementedError("TODO: Implement query_osm_buyers tool.")


def fetch_market_prices(commodity: str) -> list[dict]:
    """Placeholder tool untuk mengambil acuan harga pasar komoditas."""
    raise NotImplementedError("TODO: Implement fetch_market_prices tool.")


def compute_delivery_route(origin: dict, destination: dict) -> dict:
    """Placeholder tool untuk menghitung rute distribusi via OSRM + fallback."""
    raise NotImplementedError("TODO: Implement compute_delivery_route tool.")


def dispatch_buyer_offer_webhook(run_id: str, payload: dict) -> dict:
    """Placeholder tool untuk mengirim tautan/payload penawaran ke portal pembeli."""
    raise NotImplementedError("TODO: Implement dispatch_buyer_offer_webhook tool.")
