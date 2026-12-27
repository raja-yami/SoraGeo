"""Graf asli sampai Gate 1 dan guardrail, tanpa database (checkpoint dalam memori).

Alur penuh dengan BuyerFlow dan PostgreSQL ada di test_agent_api.py.
"""

from datetime import datetime

import pytest
from langgraph.checkpoint.memory import InMemorySaver
from langgraph.types import Command
from tests.seed_replica import BUYERS, PLOTS, FakeRepo, ndvi_series

from app.agent.buyer_flow import BuyerFlow
from app.agent.graph import GATE_1, apply_gate_1_edits, build_agent_graph
from app.agent.planner import Planner
from app.clock import WIB
from app.offers.notifier import TelegramNotifier
from app.quant import optimizer
from app.quant.ndvi_forecast import forecast_harvest

NOW = datetime(2026, 12, 25, 9, 0, tzinfo=WIB)


class NoOffers(BuyerFlow):
    """Gagal keras bila penawaran dikirim. Jalur yang diuji di sini tidak boleh sampai ke sana."""

    def dispatch_offers(self, state):
        raise AssertionError("dispatch_offers tidak boleh dipanggil")


@pytest.fixture
def graph():
    return build_agent_graph(
        repo=FakeRepo(),
        buyer_flow=NoOffers(None, TelegramNotifier("", "", ""), 72),
        planner=Planner(None),
        osrm=None,
        checkpointer=InMemorySaver(),
        clock=lambda: NOW,
    )


def start(graph, plot_codes, goal="Siap panen kapan dan jual ke siapa?", run_id="00000000-0000-4000-8000-000000000001"):
    config = {"configurable": {"thread_id": f"thread-{run_id}"}}
    graph.invoke({"run_id": run_id, "thread_id": f"thread-{run_id}", "status": "running", "goal": goal, "plot_codes": plot_codes}, config)
    return graph.get_state(config), config


def steps(values):
    return [(log["step"], log["status"]) for log in values["trace_logs"]]


def test_healthy_plot_stops_at_gate_1_with_numbers_from_quant(graph):
    snapshot, _ = start(graph, ["BRB-WNS-01"])
    values = snapshot.values
    assert values["status"] == "waiting_gate_1"
    assert steps(values) == [("fetch_ndvi_timeseries", "ok"), ("predict_harvest_stats", "ok"), ("match_buyers_and_route", "ok")]
    assert [i.value["type"] for t in snapshot.tasks for i in t.interrupts] == [GATE_1]

    expected = forecast_harvest(ndvi_series("BRB-WNS-01"), 1.25)
    forecast = values["forecast"]
    assert forecast["harvest_date"] == expected.harvest_date.isoformat()
    assert forecast["harvest_window_days"] == expected.harvest_window_days
    assert forecast["volume_kg"] == expected.volume_kg
    assert forecast["is_reliable"] is True
    assert set(forecast) == {
        "plot_id", "plot_code", "plot_name", "commodity", "harvest_date", "harvest_window_days",
        "volume_kg", "volume_ci_low_kg", "volume_ci_high_kg", "uncertainty_score", "is_reliable",
    }

    plot = PLOTS["BRB-WNS-01"]
    plan = optimizer.plan_distribution((plot["lon"], plot["lat"]), BUYERS, expected.volume_ci_low_kg, 32000, 35000, None)
    assert values["allocations"] == plan.allocations
    assert values["route_geojson"] == plan.route_geojson
    assert values["uncertainty_alert"] is None
    assert "Planner deterministik" in values["trace_logs"][0]["summary"]


@pytest.mark.parametrize("code", ["BRB-BLK-11", "BRB-BLK-12"])
def test_noisy_plot_is_rejected_before_gate_1(graph, code):
    snapshot, _ = start(graph, [code])
    values = snapshot.values
    assert values["status"] == "rejected_uncertainty"
    assert steps(values) == [("fetch_ndvi_timeseries", "ok"), ("predict_harvest_stats", "warning")]
    assert values["forecast"]["is_reliable"] is False
    assert values["allocations"] == [] and values["route_geojson"] is None
    alert = values["uncertainty_alert"]
    assert alert["action_required"] == "field_verification"
    assert alert["ticket_code"] == f"VER-20261225-0{code[-2:]}"
    assert f"±{values['forecast']['harvest_window_days']:g} hari".replace(".", ",") in alert["reason"]
    assert "derau awan" in alert["reason"]
    assert snapshot.next == () and not snapshot.tasks


def test_young_crop_is_blocked_with_its_own_reason():
    """Interval lebar karena tanaman masih muda bukan salah awan, dan alasannya harus berkata begitu."""

    class YoungCrop(FakeRepo):
        def ndvi_observations(self, code):
            return ndvi_series(code)[:-4]  # Berhenti 20 hari lebih awal, saat BRB-WNS-01 berumur 24 hari.

    graph = build_agent_graph(
        repo=YoungCrop(),
        buyer_flow=NoOffers(None, TelegramNotifier("", "", ""), 72),
        planner=Planner(None),
        osrm=None,
        checkpointer=InMemorySaver(),
        clock=lambda: NOW,
    )
    values = start(graph, ["BRB-WNS-01"])[0].values
    assert values["status"] == "rejected_uncertainty"
    assert "hari setelah tanam" in values["uncertainty_alert"]["reason"]
    assert "awan" not in values["uncertainty_alert"]["reason"]


def test_plot_named_in_goal_text_is_used(graph):
    snapshot, _ = start(graph, [], goal="Cek kesiapan panen dan tawarkan bawang merah dari petak BRB-BLK-11.")
    assert snapshot.values["status"] == "rejected_uncertainty"


def test_gate_1_reject_never_dispatches(graph):
    snapshot, config = start(graph, ["BRB-WNS-01"])
    interrupt_id = snapshot.tasks[0].interrupts[0].id
    graph.invoke(Command(resume={interrupt_id: {"decision": "reject"}}), config)
    values = graph.get_state(config).values
    assert values["status"] == "cancelled"
    assert steps(values)[-1] == ("dispatch_offers_gate_1", "warning")


def test_gate_1_with_every_allocation_zeroed_is_cancelled(graph):
    snapshot, config = start(graph, ["BRB-WNS-01"])
    edits = [{"buyer_id": a["buyer_id"], "allocated_kg": 0, "offer_price_per_kg": 0} for a in snapshot.values["allocations"]]
    graph.invoke(Command(resume={snapshot.tasks[0].interrupts[0].id: {"decision": "approve", "edited_allocations": edits}}), config)
    assert graph.get_state(config).values["status"] == "cancelled"


def test_gate_1_edits_recompute_cost_and_margin():
    params = optimizer.LogisticsParams()
    allocations = [
        {"buyer_id": "a", "allocated_kg": 300, "offer_price_per_kg": 34000, "distance_km": 10.0, "est_logistics_cost": 0, "est_net_margin": 0},
        {"buyer_id": "b", "allocated_kg": 200, "offer_price_per_kg": 33000, "distance_km": 5.0, "est_logistics_cost": 0, "est_net_margin": 0},
        {"buyer_id": "c", "allocated_kg": 100, "offer_price_per_kg": 33000, "distance_km": 5.0, "est_logistics_cost": 7, "est_net_margin": 7},
    ]
    edits = [{"buyer_id": "a", "allocated_kg": 250, "offer_price_per_kg": 34500}, {"buyer_id": "b", "allocated_kg": 0, "offer_price_per_kg": 33000}]
    result = apply_gate_1_edits(allocations, edits, params)
    assert [r["buyer_id"] for r in result] == ["a", "c"]
    cost = round(250 * (params.handling_cost_per_kg + params.freight_cost_per_kg_km * 10.0))
    assert (result[0]["est_logistics_cost"], result[0]["est_net_margin"]) == (cost, 250 * 34500 - cost)
    assert result[1] == allocations[2]  # Tidak diedit, tidak diubah.
