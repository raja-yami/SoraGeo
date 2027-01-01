"""Aplikasi asli (app.main): graf asli, BuyerFlow P4, PostgreSQL, dan sinkron agent_runs."""

import re
from datetime import datetime

import pytest

from app.agent.run_store import thread_config
from app.clock import WIB

CONTRACT_STEPS = {
    "fetch_ndvi_timeseries",
    "predict_harvest_stats",
    "match_buyers_and_route",
    "dispatch_offers_gate_1",
    "process_buyer_replies",
    "confirm_order_gate_2",
}
RUN_KEYS = {
    "logistics_params",
    "run_id", "thread_id", "status", "goal", "trace_logs", "forecast", "allocations",
    "route_geojson", "uncertainty_alert", "buyer_replies", "final_order",
}


@pytest.fixture(autouse=True)
def fixed_wib_today(monkeypatch):
    # Tanpa ini tes memakai tanggal sistem. Begitu validasi tanggal panen aktif, BRB-WNS-01
    # (panen 11 Januari 2027) akan ditahan dan tes gagal bila dijalankan sesudah 11 Januari 2027.
    monkeypatch.setattr("app.agent.graph.now_wib", lambda: datetime(2026, 12, 28, 9, 0, tzinfo=WIB))


def start(client, plot="BRB-WNS-01", goal="Bawang merah kami siap panen kapan dan jual ke siapa?"):
    response = client.post("/api/agent/runs", json={"goal": goal, "plot_codes": [plot] if plot else []})
    assert response.status_code == 200, response.text
    return response.json()


def gate_1(client, run_id, **body):
    return client.post(f"/api/agent/runs/{run_id}/approve-gate-1", json={"decision": "approve", **body})


def reply(client, token, action="accept", **extra):
    response = client.post("/api/webhooks/buyer-reply", json={"offer_token": token, "action": action, **extra})
    assert response.status_code == 200, response.text
    return response


def tokens_of(gate_1_body) -> dict[str, str]:
    return {o["buyer_id"]: o["portal_path"].rsplit("/", 1)[1] for o in gate_1_body["offers"]}


def db_row(client, run_id):
    with client.app.state.pool.connection() as conn:
        return conn.execute("SELECT * FROM agent_runs WHERE run_id = %s", (run_id,)).fetchone()


def pending(client, run_id) -> list[str]:
    snapshot = client.app.state.agent_graph.get_state(thread_config(run_id))
    return [i.value["type"] for task in snapshot.tasks for i in task.interrupts]


def status_of(client, run_id) -> str:
    return client.get(f"/api/agent/runs/{run_id}").json()["status"]


def test_healthy_plot_stops_at_gate_1_and_is_saved(app_client):
    run = start(app_client)
    assert set(run) == RUN_KEYS
    assert run["status"] == "waiting_gate_1"
    assert [log["step"] for log in run["trace_logs"]] == ["fetch_ndvi_timeseries", "predict_harvest_stats", "match_buyers_and_route"]
    assert run["forecast"]["is_reliable"] is True
    assert len(run["allocations"]) >= 2
    assert run["route_geojson"]["features"][0]["properties"]["routing_source"] == "haversine_fallback"
    assert "GEMINI_API_KEY kosong" in run["trace_logs"][0]["summary"]
    assert pending(app_client, run["run_id"]) == ["gate_1"]

    row = db_row(app_client, run["run_id"])
    assert (row["status"], row["plot_code"], row["trace_logs"]) == ("waiting_gate_1", "BRB-WNS-01", run["trace_logs"])
    assert app_client.get(f"/api/agent/runs/{run['run_id']}").json() == run
    assert app_client.get(f"/api/agent/runs/{run['run_id']}/offers").status_code == 404


@pytest.mark.parametrize("plot", ["BRB-BLK-11", "BRB-BLK-12"])
def test_noisy_plot_is_rejected_and_sends_nothing(app_client, plot):
    run = start(app_client, plot)
    assert run["status"] == "rejected_uncertainty"
    assert run["forecast"]["is_reliable"] is False
    assert run["allocations"] == [] and run["route_geojson"] is None
    assert re.fullmatch(rf"VER-\d{{8}}-0{plot[-2:]}", run["uncertainty_alert"]["ticket_code"])
    assert run["trace_logs"][-1]["status"] == "warning"
    assert pending(app_client, run["run_id"]) == []
    assert db_row(app_client, run["run_id"])["status"] == "rejected_uncertainty"
    assert app_client.get(f"/api/agent/runs/{run['run_id']}/offers").status_code == 404
    blocked = gate_1(app_client, run["run_id"])
    assert (blocked.status_code, blocked.json()["error_code"]) == (409, "INVALID_STATE_TRANSITION")


def test_full_flow_through_three_interrupts(app_client):
    run = start(app_client)
    run_id, allocations = run["run_id"], run["allocations"]
    dropped, edited = allocations[-1], allocations[0]
    edits = [
        {"buyer_id": edited["buyer_id"], "allocated_kg": edited["allocated_kg"] - 50, "offer_price_per_kg": edited["offer_price_per_kg"] + 200},
        {"buyer_id": dropped["buyer_id"], "allocated_kg": 0, "offer_price_per_kg": dropped["offer_price_per_kg"]},
    ]
    body = gate_1(app_client, run_id, edited_allocations=edits, admin_note="uji").json()
    assert body["status"] == "waiting_buyer"
    assert body["offers_dispatched"] == len(allocations) - 1
    assert body["buyer_portal_url"].startswith("/buyer-reply/")
    tokens = tokens_of(body)
    assert dropped["buyer_id"] not in tokens
    assert pending(app_client, run_id) == ["wait_for_buyers"]
    assert db_row(app_client, run_id)["status"] == "waiting_buyer"

    offer = app_client.get(f"/api/offers/{tokens[edited['buyer_id']]}").json()
    expected_terms = (edited["allocated_kg"] - 50, edited["offer_price_per_kg"] + 200)
    assert (offer["offered_kg"], offer["offered_price_per_kg"]) == expected_terms

    # Gerbang 1 tidak bisa disetujui ulang, dan Gate 2 belum terbuka selama menunggu pembeli.
    assert gate_1(app_client, run_id).status_code == 409
    early = app_client.post(f"/api/agent/runs/{run_id}/approve-gate-2", json={"decision": "confirm_order"})
    assert (early.status_code, early.json()["detail"]) == (409, {"current_status": "waiting_buyer"})

    buyer_ids = list(tokens)
    reply(app_client, tokens[buyer_ids[0]], "counter", agreed_kg=100, agreed_price_per_kg=33000)
    assert status_of(app_client, run_id) == "waiting_buyer"
    for buyer_id in buyer_ids[1:]:
        reply(app_client, tokens[buyer_id])
    # continue_run (P4) melanjutkan graf; RunSyncedGraph harus ikut memperbarui agent_runs.
    run = app_client.get(f"/api/agent/runs/{run_id}").json()
    assert run["status"] == "waiting_gate_2"
    assert len(run["buyer_replies"]) == len(buyer_ids)
    assert pending(app_client, run_id) == ["gate_2"]

    done = app_client.post(f"/api/agent/runs/{run_id}/approve-gate-2", json={"decision": "confirm_order"}).json()
    assert done["status"] == "completed"
    order = done["final_order"]
    replies = run["buyer_replies"]
    assert order["total_volume_kg"] == sum(r["agreed_kg"] for r in replies)
    assert order["total_value_idr"] == round(sum(r["agreed_kg"] * r["agreed_price_per_kg"] for r in replies))
    assert order["order_code"].startswith("ORD-BRB-")

    final = app_client.get(f"/api/agent/runs/{run_id}").json()
    assert final["status"] == "completed" and final["final_order"] == order
    assert [log["step"] for log in final["trace_logs"]] == [
        "fetch_ndvi_timeseries", "predict_harvest_stats", "match_buyers_and_route",
        "dispatch_offers_gate_1", "process_buyer_replies", "confirm_order_gate_2",
    ]
    assert {log["step"] for log in final["trace_logs"]} <= CONTRACT_STEPS
    assert db_row(app_client, run_id)["final_order"] == order
    assert pending(app_client, run_id) == []


def test_admin_continue_also_updates_agent_runs(app_client):
    run_id = start(app_client)["run_id"]
    tokens = tokens_of(gate_1(app_client, run_id).json())
    reply(app_client, next(iter(tokens.values())))
    assert app_client.post(f"/api/agent/runs/{run_id}/continue").status_code == 200
    assert db_row(app_client, run_id)["status"] == "waiting_gate_2"
    assert status_of(app_client, run_id) == "waiting_gate_2"


def test_gate_1_reject_cancels_without_offers(app_client):
    run_id = start(app_client)["run_id"]
    body = app_client.post(f"/api/agent/runs/{run_id}/approve-gate-1", json={"decision": "reject"}).json()
    assert (body["status"], body["offers_dispatched"], body["offers"]) == ("cancelled", 0, [])
    assert db_row(app_client, run_id)["status"] == "cancelled"
    assert app_client.get(f"/api/agent/runs/{run_id}/offers").status_code == 404


@pytest.mark.parametrize(
    ("make_edits", "error_code"),
    [
        (lambda a: [{"buyer_id": "22222222-2222-4222-8222-999999999999", "allocated_kg": 10, "offer_price_per_kg": 1}], "UNKNOWN_BUYER"),
        (lambda a: [{"buyer_id": x["buyer_id"], "allocated_kg": 0, "offer_price_per_kg": 1} for x in a], "NO_ALLOCATIONS"),
        (lambda a: [{"buyer_id": a[0]["buyer_id"], "allocated_kg": 10, "offer_price_per_kg": 0}], "INVALID_OFFER_PRICE"),
        (lambda a: [{"buyer_id": a[0]["buyer_id"], "allocated_kg": 900_000, "offer_price_per_kg": 34000}], "ALLOCATION_ABOVE_FORECAST"),
    ],
)
def test_invalid_gate_1_edits_keep_the_gate_open(app_client, make_edits, error_code):
    run = start(app_client)
    response = gate_1(app_client, run["run_id"], edited_allocations=make_edits(run["allocations"]))
    assert (response.status_code, response.json()["error_code"]) == (422, error_code)
    assert pending(app_client, run["run_id"]) == ["gate_1"]
    assert gate_1(app_client, run["run_id"]).json()["status"] == "waiting_buyer"


def test_gate_2_needs_at_least_one_buyer(app_client):
    run_id = start(app_client)["run_id"]
    for token in tokens_of(gate_1(app_client, run_id).json()).values():
        reply(app_client, token, "decline")
    response = app_client.post(f"/api/agent/runs/{run_id}/approve-gate-2", json={"decision": "confirm_order"})
    assert (response.status_code, response.json()["error_code"]) == (422, "NO_ORDER_ITEMS")
    cancelled = app_client.post(f"/api/agent/runs/{run_id}/approve-gate-2", json={"decision": "cancel"}).json()
    assert cancelled == {"run_id": run_id, "status": "cancelled", "final_order": None}
    assert db_row(app_client, run_id)["status"] == "cancelled"


def test_unknown_plot_and_run(app_client):
    response = app_client.post("/api/agent/runs", json={"goal": "uji", "plot_codes": ["BRB-XXX-99"]})
    assert (response.status_code, response.json()["detail"]) == (404, {"plot_codes": ["BRB-XXX-99"]})
    missing = app_client.get("/api/agent/runs/00000000-0000-4000-8000-000000000000")
    assert (missing.status_code, missing.json()["error_code"]) == (404, "RUN_NOT_FOUND")


@pytest.mark.parametrize(
    ("goal", "reason"),
    [("Buatkan puisi tentang hujan", "off_topic"), ("Jual cabai ke restoran", "other_commodity"), ("Jual BRB-WNS-99", "unknown_plot")],
)
def test_impossible_goal_is_explained_and_leaves_no_run(app_client, goal, reason):
    def rows():
        with app_client.app.state.pool.connection() as conn:
            return [conn.execute(f"SELECT count(*) AS n FROM {t}").fetchone()["n"] for t in ("agent_runs", "checkpoints")]

    before = rows()
    response = app_client.post("/api/agent/runs", json={"goal": goal})
    assert (response.status_code, response.json()["error_code"]) == (422, "GOAL_REJECTED")
    assert response.json()["detail"] == {"reason": reason}
    assert rows() == before


def test_missing_agent_runs_row_is_rebuilt_from_checkpoint(app_client):
    run = start(app_client)
    with app_client.app.state.pool.connection() as conn:
        conn.execute("DELETE FROM agent_runs WHERE run_id = %s", (run["run_id"],))
    assert app_client.get(f"/api/agent/runs/{run['run_id']}").json() == run
    assert db_row(app_client, run["run_id"])["status"] == "waiting_gate_1"


def test_create_run_is_rate_limited(app_client, monkeypatch):
    from app.config import settings

    monkeypatch.setattr(settings, "agent_runs_per_minute", 2)
    body = {"goal": "uji batas", "plot_codes": ["BRB-XXX-99"]}
    assert [app_client.post("/api/agent/runs", json=body).status_code for _ in range(2)] == [404, 404]
    limited = app_client.post("/api/agent/runs", json=body)
    assert limited.status_code == 429
    assert set(limited.json()) == {"error_code", "message", "detail"}
    assert limited.json()["error_code"] == "RATE_LIMITED"
    assert app_client.get("/api/geo/plots").status_code == 200  # Endpoint lain tidak dibatasi.


@pytest.mark.parametrize("split", [False, True])
def test_fleet_boundary_before_dispatch(app_client, split):
    run = start(app_client)
    rid = run["run_id"]
    assert run["logistics_params"]["capacity_kg"] == 2500
    edits = [dict(buyer_id=a["buyer_id"], allocated_kg=0, offer_price_per_kg=33003)
             for a in run["allocations"]]
    edits[1]["allocated_kg"] = 120 if split else 0
    edits[0]["allocated_kg"] = 2500.01 - edits[1]["allocated_kg"]
    rejected = gate_1(app_client, rid, edited_allocations=edits)
    assert (rejected.status_code, rejected.json()["error_code"]) == (422, "ALLOCATION_ABOVE_CAPACITY")
    assert pending(app_client, rid) == ["gate_1"]
    assert app_client.get(f"/api/agent/runs/{rid}/offers").status_code == 404
    edits[0]["allocated_kg"] = 2500 - edits[1]["allocated_kg"]
    assert gate_1(app_client, rid, edited_allocations=edits).json()["offers_dispatched"] == 1 + split


def test_request_id_replay_and_conflict(app_client):
    from uuid import uuid4

    body = {"goal": "Kapan bawang merah siap panen?", "plot_codes": ["BRB-WNS-01"], "request_id": str(uuid4())}
    first = app_client.post("/api/agent/runs", json=body)
    assert first.status_code == 200 and first.json()["run_id"] == body["request_id"]
    assert app_client.post("/api/agent/runs", json=body).json() == first.json()
    assert app_client.post("/api/agent/runs", json={**body, "goal": "Jual bawang lain"}).status_code == 409


def test_checkpoint_wins_during_sync_failure_and_parallel_decisions(app_client, monkeypatch):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier

    run = start(app_client)
    rid = run["run_id"]
    graph = app_client.app.state.agent_graph
    transitions = []
    invoke = graph.invoke

    def counted(*args, **kwargs):
        transitions.append(1)
        return invoke(*args, **kwargs)

    def fail(*args):
        raise RuntimeError("simulated projection failure")

    monkeypatch.setattr(graph, "invoke", counted)
    monkeypatch.setattr("app.agent.run_store.upsert_run", fail)

    def race(post):
        barrier = Barrier(2)
        def attempt():
            barrier.wait(timeout=10)
            return post()
        with ThreadPoolExecutor(2) as executor:
            futures = [executor.submit(attempt) for _ in range(2)]
            responses = sorted([f.result(timeout=30) for f in futures], key=lambda r: r.status_code)
        assert [r.status_code for r in responses] == [200, 409]
        return responses[0].json()

    result = race(lambda: gate_1(app_client, rid))
    assert len(transitions) == 1
    assert result["offers_dispatched"] == len(run["allocations"])
    assert db_row(app_client, rid)["status"] == "waiting_gate_1"
    assert status_of(app_client, rid) == "waiting_buyer"
    for token in tokens_of(result).values():
        reply(app_client, token)
    assert status_of(app_client, rid) == "waiting_gate_2"
    transitions.clear()
    done = race(lambda: app_client.post(f"/api/agent/runs/{rid}/approve-gate-2", json={"decision": "confirm_order"}))
    assert len(transitions) == 1
    final = app_client.get(f"/api/agent/runs/{rid}").json()
    assert final["status"] == "completed" and final["final_order"] == done["final_order"]
    assert sum(log["step"] == "confirm_order_gate_2" for log in final["trace_logs"]) == 1
