"""Tool baca-saja untuk Gemini Function Calling (NDVI, OSM, harga, rute).

Semua angka yang dikembalikan tool dihitung oleh app/quant atau dibaca dari PostGIS. Gemini
hanya membacanya untuk memilih petak dan jenis pembeli, lalu memanggil submit_plan.

Pengiriman penawaran sengaja tidak ada di sini. Gemini tidak boleh bisa memanggilnya; penawaran
hanya dikirim oleh node dispatch_offers setelah Gate 1 disetujui admin (lihat buyer_flow.py).
"""

import logging
from collections.abc import Callable
from datetime import date
from typing import Any, Protocol

from google.genai import types

from app.geo.repository import BUYER_TYPES
from app.quant import optimizer
from app.quant.ndvi_forecast import HarvestForecast, InsufficientNdviData, NdviObservation, forecast_harvest

logger = logging.getLogger(__name__)

SUBMIT_PLAN = "submit_plan"
REJECT_GOAL = "reject_goal"
READ_ONLY_TOOLS = (
    "list_plots",
    "fetch_ndvi_forecast",
    "query_osm_buyers",
    "fetch_market_prices",
    "compute_delivery_route",
)


class GeoData(Protocol):
    """Bagian GeoRepository yang dipakai agen. Tes memakai versi dalam memori."""

    def plots(self) -> list[dict[str, Any]]: ...

    def plot(self, code: str) -> dict[str, Any] | None: ...

    def ndvi_observations(self, code: str) -> list[NdviObservation]: ...

    def buyers(self, buyer_types: list[str] | None = None) -> list[optimizer.Buyer]: ...

    def latest_market_price(self, commodity: str) -> dict[str, Any] | None: ...


class PlannerTools:
    """Satu instance per run. Hasil baca petak dan prediksi di-cache selama run itu."""

    def __init__(self, repo: GeoData, osrm: optimizer.OsrmClient | None, today: date) -> None:
        self._repo = repo
        self._osrm = osrm
        self.today = today
        self._plots: dict[str, dict[str, Any]] | None = None
        self._forecasts: dict[str, HarvestForecast | None] = {}

    def plots_by_code(self) -> dict[str, dict[str, Any]]:
        if self._plots is None:
            self._plots = {plot["code"]: plot for plot in self._repo.plots()}
        return self._plots

    def forecast(self, code: str) -> HarvestForecast | None:
        """Prediksi dari app/quant. None bila observasi NDVI tidak cukup."""
        if code not in self._forecasts:
            plot = self.plots_by_code()[code]
            try:
                self._forecasts[code] = forecast_harvest(
                    self._repo.ndvi_observations(code), plot["area_ha"], plot["commodity"]
                )
            except InsufficientNdviData:
                self._forecasts[code] = None
        return self._forecasts[code]

    # Tool yang boleh dipanggil Gemini. Nama dan argumennya sama dengan tool_declarations().

    def list_plots(self) -> dict[str, Any]:
        return {
            "plots": [
                {
                    "plot_code": p["code"],
                    "name": p["name"],
                    "village": p["village"],
                    "district": p["district"],
                    "commodity": p["commodity"],
                    "area_ha": p["area_ha"],
                    "latest_ndvi": p["latest_ndvi"],
                }
                for p in self.plots_by_code().values()
            ]
        }

    def fetch_ndvi_forecast(self, plot_code: str) -> dict[str, Any]:
        code = str(plot_code).strip().upper()
        if code not in self.plots_by_code():
            return {"error": f"Petak {code} tidak ada."}
        result = self.forecast(code)
        if result is None:
            return {"plot_code": code, "is_reliable": False, "error": "Observasi NDVI tidak cukup."}
        return {
            "plot_code": code,
            "harvest_date": result.harvest_date.isoformat(),
            "days_from_today": (result.harvest_date - self.today).days,
            "harvest_window_days": result.harvest_window_days,
            "is_reliable": result.is_reliable,
            "observations": result.n_observations,
            "cloudy_observations": result.n_cloudy,
        }

    def query_osm_buyers(self, buyer_type: str | None = None) -> dict[str, Any]:
        if buyer_type is not None and buyer_type not in BUYER_TYPES:
            return {"error": f"buyer_type harus salah satu dari {', '.join(BUYER_TYPES)}."}
        buyers = self._repo.buyers([buyer_type] if buyer_type else None)
        return {
            "buyers": [
                {"buyer_id": b.buyer_id, "name": b.name, "buyer_type": b.buyer_type} for b in buyers
            ]
        }

    def fetch_market_prices(self, commodity: str = "bawang_merah") -> dict[str, Any]:
        row = self._repo.latest_market_price(commodity)
        if row is None:
            return {"error": f"Belum ada harga acuan untuk {commodity}."}
        return {
            "commodity": row["commodity"],
            "reference_price_per_kg": round(row["price_per_kg"]),
            "source": row["source"],
            "is_fallback_cache": row["is_fallback_cache"],
        }

    def compute_delivery_route(self, plot_code: str, buyer_id: str) -> dict[str, Any]:
        plot = self.plots_by_code().get(str(plot_code).strip().upper())
        buyer = next((b for b in self._repo.buyers() if b.buyer_id == buyer_id), None)
        if plot is None or buyer is None:
            return {"error": "Petak atau pembeli tidak ditemukan."}
        distances, source = optimizer.road_distances_km(
            (plot["lon"], plot["lat"]), [(buyer.lon, buyer.lat)], self._osrm
        )
        return {"distance_km": round(distances[0], 1), "routing_source": source}

    def call(self, name: str, args: dict[str, Any]) -> dict[str, Any]:
        """Jalankan tool baca-saja. Galat dikembalikan ke Gemini sebagai {"error": ...}."""
        handlers: dict[str, Callable[..., dict[str, Any]]] = {n: getattr(self, n) for n in READ_ONLY_TOOLS}
        handler = handlers.get(name)
        if handler is None:
            return {"error": f"Tool {name} tidak tersedia."}
        try:
            return handler(**args)
        except TypeError:
            return {"error": f"Argumen untuk {name} tidak valid."}
        except Exception:
            logger.exception("Tool %s gagal.", name)
            return {"error": f"Tool {name} gagal dijalankan."}


def tool_declarations() -> list[types.FunctionDeclaration]:
    """Deklarasi untuk Gemini: lima tool baca-saja, submit_plan, dan reject_goal. Tidak ada tool penawaran."""
    plot_code = {"type": "string", "description": "Kode petak, misalnya BRB-WNS-01."}
    buyer_type = {"type": "string", "enum": list(BUYER_TYPES)}
    return [
        types.FunctionDeclaration(
            name="list_plots",
            description="Daftar petak koperasi beserta desa, kecamatan, luas, dan NDVI terbaru.",
        ),
        types.FunctionDeclaration(
            name="fetch_ndvi_forecast",
            description=(
                "Prediksi tanggal panen satu petak dari deret NDVI, dihitung sistem. "
                "is_reliable false berarti interval ketidakpastian melebihi ambang 3 hari."
            ),
            parameters_json_schema={"type": "object", "properties": {"plot_code": plot_code}, "required": ["plot_code"]},
        ),
        types.FunctionDeclaration(
            name="query_osm_buyers",
            description="Daftar pembeli (warung, katering, restoran, pasar) di koridor Brebes-Tegal-Slawi.",
            parameters_json_schema={"type": "object", "properties": {"buyer_type": buyer_type}},
        ),
        types.FunctionDeclaration(
            name="fetch_market_prices",
            description="Harga acuan pasar terbaru untuk satu komoditas.",
            parameters_json_schema={
                "type": "object",
                "properties": {"commodity": {"type": "string", "description": "Default bawang_merah."}},
            },
        ),
        types.FunctionDeclaration(
            name="compute_delivery_route",
            description="Jarak jalan dari petak ke satu pembeli (OSRM, cadangan Haversine x 1,3).",
            parameters_json_schema={
                "type": "object",
                "properties": {"plot_code": plot_code, "buyer_id": {"type": "string"}},
                "required": ["plot_code", "buyer_id"],
            },
        ),
        types.FunctionDeclaration(
            name=SUBMIT_PLAN,
            description="Kirim pilihan akhir petak dan jenis pembeli. Panggil tepat satu kali.",
            parameters_json_schema={
                "type": "object",
                "properties": {
                    "plot_code": plot_code,
                    "buyer_types": {
                        "type": "array",
                        "items": buyer_type,
                        "description": "Kosong berarti semua jenis pembeli.",
                    },
                },
                "required": ["plot_code", "buyer_types"],
            },
        ),
        types.FunctionDeclaration(
            name=REJECT_GOAL,
            description="Tolak tujuan yang tidak bisa dikerjakan. Dipakai sebagai pengganti submit_plan.",
            parameters_json_schema={
                "type": "object",
                "properties": {
                    "reason": {
                        "type": "string",
                        "enum": ["off_topic", "other_commodity", "unknown_plot"],
                        "description": (
                            "off_topic: bukan soal panen atau penjualan. other_commodity: komoditas selain "
                            "bawang merah. unknown_plot: petak atau desa yang disebut tidak ada di list_plots."
                        ),
                    }
                },
                "required": ["reason"],
            },
        ),
    ]
