"""LangGraph StateGraph agen Sora: planner, guardrail ketidakpastian, dan tiga interrupt().

    plan_goal -> fetch_ndvi_timeseries -> predict_harvest_stats
      tidak andal -> uncertainty_guardrail -> END                         (rejected_uncertainty)
      andal       -> match_buyers_and_route -> approval_gate_1            [interrupt gate_1]
                       reject  -> END                                     (cancelled)
                       approve -> dispatch_offers -> await_buyer_replies  [interrupt wait_for_buyers, P4]
                                  -> approval_gate_2                      [interrupt gate_2]
                                  -> END                                  (completed | cancelled)

Gemini hanya dipakai di plan_goal untuk memilih petak dan jenis pembeli. Semua angka di node lain
berasal dari app/quant dan PostGIS, dan semua teks trace_logs adalah template di file ini.
dispatch_offers hanya bisa dicapai dari cabang approve Gate 1.
"""

from collections.abc import Callable
from datetime import date, datetime
from typing import Any

from langgraph.graph import END, START, StateGraph
from langgraph.types import interrupt
from psycopg_pool import ConnectionPool

from app.agent.buyer_flow import BuyerFlow, order_items
from app.agent.planner import Planner, create_planner
from app.agent.run_store import RunSyncedGraph
from app.agent.state import AgentState
from app.agent.tools import GeoData, PlannerTools
from app.clock import now_wib
from app.config import Settings
from app.db import create_checkpointer
from app.geo.repository import GeoRepository
from app.offers.notifier import TelegramNotifier
from app.quant import optimizer
from app.quant.ndvi_forecast import (
    CROPS,
    UNCERTAINTY_THRESHOLD_DAYS,
    InsufficientNdviData,
    NdviObservation,
    forecast_harvest,
)

GATE_1 = "gate_1"
GATE_2 = "gate_2"
# Di atas proporsi ini, penyebab interval lebar ditulis sebagai derau awan.
CLOUDY_CAUSE_FRACTION = 0.3
# Sebelum umur ini NDVI baru mulai naik, jadi tanggal panennya memang belum bisa dipastikan.
YOUNG_CROP_DAYS = 35
MONTHS = (
    "Januari", "Februari", "Maret", "April", "Mei", "Juni",
    "Juli", "Agustus", "September", "Oktober", "November", "Desember",
)


class AgentNodes:
    def __init__(
        self,
        repo: GeoData,
        planner: Planner,
        osrm: optimizer.OsrmClient | None,
        logistics: optimizer.LogisticsParams,
        clock: Callable[[], datetime],
    ) -> None:
        self._repo = repo
        self._planner = planner
        self._osrm = osrm
        self._logistics = logistics
        self._clock = clock

    def plan_goal(self, state: AgentState) -> dict[str, Any]:
        tools = PlannerTools(self._repo, self._osrm, self._clock().date())
        plan = self._planner.plan(state["goal"], state.get("plot_codes") or [], tools)
        return {"status": "running", "plan": plan.to_state()}

    def fetch_ndvi_timeseries(self, state: AgentState) -> dict[str, Any]:
        plan = state["plan"]
        plot = self._repo.plot(plan["plot_code"])
        if plot is None:
            raise LookupError(f"Petak {plan['plot_code']} tidak ditemukan.")
        observations = self._repo.ndvi_observations(plot["code"])
        series = [
            {"obs_date": o.obs_date.isoformat(), "ndvi": o.ndvi, "quality_flag": o.quality_flag, "source": o.source}
            for o in observations
        ]
        planner_note = _planner_note(plan)
        if series:
            status = "ok"
            summary = (
                f"{planner_note} Mengambil {len(series)} observasi {_ndvi_label(series)} untuk petak {plot['code']} "
                f"({plot['village']}). Tutupan awan {round(_cloud_fraction(series) * 100)}% observasi."
            )
        else:
            status = "warning"
            summary = f"{planner_note} Tidak ada observasi NDVI untuk petak {plot['code']} ({plot['village']})."
        return {
            "plot": {k: plot[k] for k in ("id", "code", "name", "village", "district", "commodity", "area_ha", "lon", "lat")},
            "ndvi_series": series,
            "trace_logs": self._log(state, "fetch_ndvi_timeseries", status, summary),
        }

    def predict_harvest_stats(self, state: AgentState) -> dict[str, Any]:
        plot = state["plot"]
        observations = [
            NdviObservation(date.fromisoformat(o["obs_date"]), o["ndvi"], o["quality_flag"]) for o in state["ndvi_series"]
        ]
        try:
            result = forecast_harvest(observations, plot["area_ha"], plot["commodity"])
        except InsufficientNdviData as exc:
            return {
                "forecast": None,
                "trace_logs": self._log(state, "predict_harvest_stats", "warning", f"{exc} Penawaran diblokir."),
            }
        forecast = {
            "plot_id": plot["id"],
            "plot_code": plot["code"],
            "plot_name": plot["name"],
            "commodity": plot["commodity"],
            "harvest_date": result.harvest_date.isoformat(),
            "harvest_window_days": result.harvest_window_days,
            "volume_kg": result.volume_kg,
            "volume_ci_low_kg": result.volume_ci_low_kg,
            "volume_ci_high_kg": result.volume_ci_high_kg,
            "uncertainty_score": result.uncertainty_score,
            "is_reliable": result.is_reliable,
        }
        if result.is_reliable:
            status, summary = "ok", (
                f"Estimasi panen {_date(result.harvest_date)} (±{_decimal(result.harvest_window_days)} hari, CI 95%), "
                f"volume {_kg(result.volume_kg)} kg (CI {_kg(result.volume_ci_low_kg)}-{_kg(result.volume_ci_high_kg)} kg). "
                f"Lolos ambang ketidakpastian ±{result.threshold_days:g} hari."
            )
        else:
            status, summary = "warning", (
                f"Interval ketidakpastian ±{_decimal(result.harvest_window_days)} hari, "
                f"melebihi ambang ±{result.threshold_days:g} hari. Penawaran diblokir."
            )
        return {"forecast": forecast, "trace_logs": self._log(state, "predict_harvest_stats", status, summary)}

    def uncertainty_guardrail(self, state: AgentState) -> dict[str, Any]:
        """Blokir penawaran dan terbitkan tiket verifikasi lapangan. Tidak ada langkah Gate 1."""
        plot, forecast = state["plot"], state.get("forecast")
        cloud = _cloud_fraction(state["ndvi_series"])
        if forecast is None:
            reason = f"Observasi NDVI petak {plot['code']} belum cukup untuk memperkirakan tanggal panen."
        else:
            age = _crop_age_days(forecast, state["ndvi_series"])
            if cloud >= CLOUDY_CAUSE_FRACTION:
                label = _ndvi_label(state["ndvi_series"])
                cause = f"akibat derau awan pada {label} ({round(cloud * 100)}% observasi berawan)."
            elif age < YOUNG_CROP_DAYS:
                cause = f"karena tanaman baru sekitar {age} hari setelah tanam."
            else:
                cause = "akibat derau pada deret NDVI."
            reason = (
                f"Lebar interval prediksi (±{_decimal(forecast['harvest_window_days'])} hari) melebihi ambang aman "
                f"(±{UNCERTAINTY_THRESHOLD_DAYS:g} hari) {cause}"
            )
        checklist = [
            f"Cek fisik leher batang (rebah >60%) di Petak {plot['code']}",
            "Ukur sampel berat umbi pada 3 titik acak",
        ]
        if cloud >= CLOUDY_CAUSE_FRACTION:
            checklist.append("Foto kanopi dari 4 sudut petak sebagai pengganti citra berawan")
        return {
            "status": "rejected_uncertainty",
            "allocations": [],
            "route_geojson": None,
            "uncertainty_alert": {
                "reason": reason,
                "action_required": "field_verification",
                "ticket_code": f"VER-{self._clock():%Y%m%d}-{int(plot['code'][-2:]):03d}",
                "checklist": checklist,
            },
        }

    def match_buyers_and_route(self, state: AgentState) -> dict[str, Any]:
        plan, plot, forecast = state["plan"], state["plot"], state["forecast"]
        origin = (plot["lon"], plot["lat"])
        buyers = self._repo.buyers(plan["buyer_types"] or None)
        types_note = f" ({', '.join(plan['buyer_types'])})" if plan["buyer_types"] else ""
        price = self._repo.latest_market_price(plot["commodity"])
        if price is None:
            summary = f"Harga acuan {plot['commodity']} belum tersedia, jadi belum ada alokasi. Tolak di Gate 1."
            return self._gate_1_ready(state, [], None, None, "warning", summary)

        result = optimizer.plan_distribution(
            origin,
            buyers,
            forecast["volume_ci_low_kg"],
            price["price_per_kg"],
            price["price_max_per_kg"],
            self._osrm,
            self._logistics,
        )
        chosen = {a["buyer_id"] for a in result.allocations}
        logistics = {
            "origin": list(origin),
            "buyer_points": {b.buyer_id: [b.lon, b.lat] for b in buyers if b.buyer_id in chosen},
            "supply_kg": result.supply_kg,
            "reference_price_per_kg": round(price["price_per_kg"]),
        }
        if not result.allocations:
            summary = (
                f"Tidak ada pembeli{types_note} yang menguntungkan dari {result.candidate_count} kandidat. "
                "Tolak di Gate 1 atau ubah tujuan."
            )
            return self._gate_1_ready(state, [], None, logistics, "warning", summary)

        route = result.route_geojson["features"][0]["properties"]
        source = "OSRM" if result.distance_source == optimizer.OSRM else "Haversine × 1,3 (OSRM tidak tersedia)"
        margin = sum(a["est_net_margin"] for a in result.allocations)
        summary = (
            f"Memilih {len(result.allocations)} dari {result.candidate_count} pembeli{types_note} dengan optimasi LP. "
            f"Pasokan {_kg(result.supply_kg)} kg, yaitu yang terkecil dari batas bawah estimasi "
            f"({_kg(forecast['volume_ci_low_kg'])} kg) dan kapasitas armada ({_kg(self._logistics.capacity_kg)} kg). "
            f"Harga acuan Rp{_kg(price['price_per_kg'])}/kg. "
            f"Jarak via {source}, rute {_decimal(route['total_distance_km'])} km. Estimasi margin bersih Rp{_kg(margin)}."
        )
        return self._gate_1_ready(state, result.allocations, result.route_geojson, logistics, "ok", summary)

    def approval_gate_1(self, state: AgentState) -> dict[str, Any]:
        """Interrupt #1. Payload resume = body POST /approve-gate-1 yang sudah divalidasi route."""
        decision = interrupt({"type": GATE_1})
        if decision.get("decision") != "approve":
            summary = "Admin menolak di Gate 1. Tidak ada penawaran yang dikirim."
            return self._cancelled(state, "dispatch_offers_gate_1", summary, gate_1_decision=decision)

        allocations = apply_gate_1_edits(state["allocations"], decision.get("edited_allocations"), self._logistics)
        if not allocations:
            summary = "Semua alokasi dikosongkan di Gate 1. Tidak ada penawaran yang dikirim."
            return self._cancelled(state, "dispatch_offers_gate_1", summary, gate_1_decision=decision)

        route = state.get("route_geojson")
        logistics = state.get("logistics") or {}
        if {a["buyer_id"] for a in allocations} != {a["buyer_id"] for a in state["allocations"]} and logistics:
            stops = [tuple(logistics["buyer_points"][a["buyer_id"]]) for a in allocations]
            route = optimizer.build_route(tuple(logistics["origin"]), stops, self._osrm, self._logistics)
        return {"status": "running", "allocations": allocations, "route_geojson": route, "gate_1_decision": decision}

    def approval_gate_2(self, state: AgentState) -> dict[str, Any]:
        """Interrupt #2. Payload resume = body POST /approve-gate-2 yang sudah divalidasi route."""
        decision = interrupt({"type": GATE_2})
        if decision.get("decision") != "confirm_order":
            return self._cancelled(
                state, "confirm_order_gate_2", "Admin membatalkan pesanan di Gate 2.", gate_2_decision=decision
            )
        items = order_items(state.get("buyer_replies") or [], decision.get("excluded_buyer_ids"))
        if not items:
            summary = "Tidak ada pembeli yang setuju, jadi pesanan tidak dibuat."
            return self._cancelled(state, "confirm_order_gate_2", summary, gate_2_decision=decision)

        total_kg = _whole(round(sum(item["agreed_kg"] for item in items), 2))
        total_value = round(sum(item["agreed_kg"] * item["agreed_price_per_kg"] for item in items))
        harvest = (state.get("forecast") or {}).get("harvest_date", "").replace("-", "")
        order_code = f"ORD-BRB-{harvest}-{state['run_id'][:6].upper()}"
        return {
            "status": "completed",
            "gate_2_decision": decision,
            "final_order": {
                "order_code": order_code,
                "locked_at": self._clock().isoformat(),
                "total_volume_kg": total_kg,
                "total_value_idr": total_value,
                "items": items,
            },
            "trace_logs": self._log(
                state,
                "confirm_order_gate_2",
                "ok",
                f"Pesanan {order_code} dikunci: {_kg(total_kg)} kg senilai Rp{_kg(total_value)} "
                f"untuk {len(items)} pembeli.",
            ),
        }

    def _gate_1_ready(self, state, allocations, route, logistics, status, summary) -> dict[str, Any]:
        return {
            "status": "waiting_gate_1",
            "allocations": allocations,
            "route_geojson": route,
            "logistics": logistics,
            "uncertainty_alert": None,
            "trace_logs": self._log(state, "match_buyers_and_route", status, summary),
        }

    def _cancelled(self, state: AgentState, step: str, summary: str, **extra: Any) -> dict[str, Any]:
        return {"status": "cancelled", "trace_logs": self._log(state, step, "warning", summary), **extra}

    def _log(self, state: AgentState, step: str, status: str, summary: str) -> list[dict[str, Any]]:
        entry = {"step": step, "status": status, "timestamp": self._clock().isoformat(), "summary": summary}
        return [*state.get("trace_logs", []), entry]


def apply_gate_1_edits(
    allocations: list[dict[str, Any]],
    edits: list[dict[str, Any]] | None,
    params: optimizer.LogisticsParams,
) -> list[dict[str, Any]]:
    """Terapkan edit admin. allocated_kg 0 mengeluarkan pembeli. Biaya dan margin dihitung ulang."""
    by_id = {edit["buyer_id"]: edit for edit in edits or []}
    result = []
    for item in allocations:
        edit = by_id.get(item["buyer_id"])
        if edit is None:
            result.append(item)
            continue
        kg, price = _whole(edit["allocated_kg"]), int(edit["offer_price_per_kg"])
        if kg <= 0:
            continue
        cost, margin = optimizer.allocation_economics(kg, price, item["distance_km"], params)
        result.append({**item, "allocated_kg": kg, "offer_price_per_kg": price, "est_logistics_cost": cost, "est_net_margin": margin})
    return result


def build_agent_graph(
    *,
    repo: GeoData,
    buyer_flow: BuyerFlow,
    planner: Planner,
    osrm: optimizer.OsrmClient | None,
    checkpointer: Any,
    logistics: optimizer.LogisticsParams = optimizer.LogisticsParams(),
    clock: Callable[[], datetime] = now_wib,
):
    nodes = AgentNodes(repo, planner, osrm, logistics, clock)
    builder = StateGraph(AgentState)
    builder.add_node("plan_goal", nodes.plan_goal)
    builder.add_node("fetch_ndvi_timeseries", nodes.fetch_ndvi_timeseries)
    builder.add_node("predict_harvest_stats", nodes.predict_harvest_stats)
    builder.add_node("uncertainty_guardrail", nodes.uncertainty_guardrail)
    builder.add_node("match_buyers_and_route", nodes.match_buyers_and_route)
    builder.add_node("approval_gate_1", nodes.approval_gate_1)
    builder.add_node("dispatch_offers", buyer_flow.dispatch_offers)
    builder.add_node("await_buyer_replies", buyer_flow.await_buyer_replies)
    builder.add_node("approval_gate_2", nodes.approval_gate_2)

    builder.add_edge(START, "plan_goal")
    builder.add_edge("plan_goal", "fetch_ndvi_timeseries")
    builder.add_edge("fetch_ndvi_timeseries", "predict_harvest_stats")
    builder.add_conditional_edges(
        "predict_harvest_stats", _after_prediction, ["match_buyers_and_route", "uncertainty_guardrail"]
    )
    builder.add_edge("uncertainty_guardrail", END)
    builder.add_edge("match_buyers_and_route", "approval_gate_1")
    builder.add_conditional_edges("approval_gate_1", _after_gate_1, ["dispatch_offers", END])
    builder.add_edge("dispatch_offers", "await_buyer_replies")
    builder.add_edge("await_buyer_replies", "approval_gate_2")
    builder.add_edge("approval_gate_2", END)
    return builder.compile(checkpointer=checkpointer)


def create_agent_graph(pool: ConnectionPool, settings: Settings) -> RunSyncedGraph:
    """Rakit graf produksi dari settings. Dipanggil sekali di lifespan main.py."""
    notifier = TelegramNotifier(settings.telegram_bot_token, settings.telegram_demo_chat_id, settings.portal_base_url)
    graph = build_agent_graph(
        repo=GeoRepository(pool),
        buyer_flow=BuyerFlow(pool, notifier, ttl_hours=settings.offer_ttl_hours),
        planner=create_planner(settings.gemini_api_key, settings.gemini_model, settings.gemini_timeout_seconds),
        osrm=optimizer.OsrmClient(settings.osrm_base_url),
        checkpointer=create_checkpointer(pool),
    )
    return RunSyncedGraph(graph, pool)


def _after_prediction(state: AgentState) -> str:
    forecast = state.get("forecast")
    return "match_buyers_and_route" if forecast and forecast["is_reliable"] else "uncertainty_guardrail"


def _after_gate_1(state: AgentState) -> str:
    return END if state["status"] == "cancelled" else "dispatch_offers"


def _planner_note(plan: dict[str, Any]) -> str:
    if plan["source"] == "gemini":
        return f"Planner Gemini memilih petak {plan['plot_code']} setelah {len(plan['tool_calls'])} pemanggilan tool."
    return f"Planner deterministik memilih petak {plan['plot_code']} ({plan['fallback_reason']})."


def _ndvi_label(series: list[dict[str, Any]]) -> str:
    """Deret dari seed dihitung dengan rumus, jadi tidak boleh disebut citra Sentinel-2."""
    return "NDVI simulasi" if any(o.get("source") == "simulasi" for o in series) else "NDVI Sentinel-2"


def _cloud_fraction(series: list[dict[str, Any]]) -> float:
    return sum(o["quality_flag"] == "cloudy" for o in series) / len(series) if series else 0.0


def _crop_age_days(forecast: dict[str, Any], series: list[dict[str, Any]]) -> int:
    """Umur tanaman pada pengamatan terakhir menurut model, dalam hari setelah tanam."""
    left = date.fromisoformat(forecast["harvest_date"]) - date.fromisoformat(series[-1]["obs_date"])
    return round(CROPS[forecast["commodity"]].harvest_age_days) - left.days


def _date(value: date) -> str:
    return f"{value.day} {MONTHS[value.month - 1]} {value.year}"


def _decimal(value: float) -> str:
    return f"{value:g}".replace(".", ",")


def _whole(value: float) -> float | int:
    return int(value) if float(value).is_integer() else value


def _kg(value: float) -> str:
    """Pemisah ribuan titik, sama dengan contoh kontrak (1.200 kg, Rp28.900.000)."""
    return f"{round(value):,}".replace(",", ".")
