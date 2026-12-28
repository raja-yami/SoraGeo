"""Restart server dan kompatibilitas checkpoint untuk validasi tanggal panen (spec p1-day2-sale-window-review).

- Tugas 8.4 (Requirement 3.5): server restart saat run menunggu Gate 1. Aplikasi asli (app.main)
  dengan PostgreSQL, PostgresSaver, dan BuyerFlow P4. Restart ditiru dengan mengganti
  app.state.agent_graph dengan graf baru dari create_agent_graph di atas pool yang sama, sehingga
  satu-satunya yang tersisa dari instance lama adalah checkpoint di database.
- Tugas 8.5 (Requirement 3.6): checkpoint di PostgresSaver tetap terbaca dan bisa di-resume oleh graf
  dengan skema state yang berbeda, ke dua arah:
  - checkpoint baru (memuat sale_window) oleh graf berskema main 7a34449 (arah rollback);
  - checkpoint berskema main (tanpa sale_window) oleh graf baru (checkpoint lama sesudah deploy).

Semua tes di sini butuh TEST_DATABASE_URL dan dilewati tanpa itu. Gemini, OSRM, dan Telegram tidak
dipakai (fixture app_client di conftest mengosongkan ketiganya).
"""

import threading
from datetime import date
from typing import Any, TypedDict

import pytest
from langgraph.graph import END, START, StateGraph
from tests.sale_window_helpers import Clock, RecordingFlow, approve, build_graph, day_at, draft, harvest_of, pending
from tests.seed_replica import FakeRepo

from app.agent.graph import AgentNodes, create_agent_graph
from app.agent.planner import Planner
from app.agent.run_store import thread_config
from app.agent.state import AgentRunStatus, AgentState
from app.offers.notifier import TelegramNotifier
from app.quant import optimizer

CODE = "BRB-WNS-01"
GOAL = "Bawang merah kami siap panen kapan dan jual ke siapa?"


# Tugas 8.4: restart di atas PostgresSaver. Requirement 3.5


@pytest.fixture
def clock(monkeypatch):
    """Jam_Agen graf produksi, mulai 8 Januari 2027 pukul 09.00 WIB (BRB-WNS-01, d = 3).

    _wib_now di graph.py membaca app.agent.graph.now_wib setiap kali dipanggil, jadi graf yang
    dirakit sesudah patch, termasuk graf pengganti saat restart, ikut memakai jam ini.
    """
    fake = Clock(day_at(CODE, 3))
    monkeypatch.setattr("app.agent.graph.now_wib", fake)
    return fake


@pytest.fixture
def sent_offers(monkeypatch):
    """Spy TelegramNotifier.send_offer di tingkat kelas, jadi notifier graf lama dan graf baru ikut tercatat.

    Spy mengembalikan False seperti notifier tanpa token, jadi tidak ada pesan yang dikirim. Pemanggilnya
    (BuyerFlow) mengirim lewat ThreadPoolExecutor, karena itu daftar panggilan dijaga dengan lock.
    """
    calls: list[dict[str, str]] = []
    lock = threading.Lock()

    def spy(self, offer: dict[str, Any], path: str) -> bool:
        with lock:
            calls.append({"run_id": str(offer["run_id"]), "buyer_id": str(offer["buyer_id"]), "path": path})
        return False

    monkeypatch.setattr(TelegramNotifier, "send_offer", spy)
    return calls


def start_run(client) -> dict[str, Any]:
    response = client.post("/api/agent/runs", json={"goal": GOAL, "plot_codes": [CODE]})
    assert response.status_code == 200, response.text
    return response.json()


def restart_server(client, monkeypatch):
    """Tiru restart: graf baru dari create_agent_graph di atas pool yang sama dengan settings tes.

    settings sudah di-monkeypatch oleh app_client (Gemini, OSRM, dan Telegram kosong). Graf lama
    tidak dipakai lagi sesudah ini, dan dikembalikan oleh monkeypatch saat tes selesai.
    """
    from app.config import settings

    old = client.app.state.agent_graph
    new = create_agent_graph(client.app.state.pool, settings)
    monkeypatch.setattr(client.app.state, "agent_graph", new)
    assert old is not None
    assert new is not old
    assert client.app.state.agent_graph is new
    return new


def gate_1(client, run_id: str):
    return client.post(f"/api/agent/runs/{run_id}/approve-gate-1", json={"decision": "approve"})


def offer_rows(client, run_id: str) -> tuple[int, int]:
    """Jumlah baris (offer_rounds, offers) untuk run ini."""
    with client.app.state.pool.connection() as conn:
        return tuple(
            conn.execute(f"SELECT count(*) AS n FROM {table} WHERE run_id = %s", (run_id,)).fetchone()["n"]
            for table in ("offer_rounds", "offers")
        )


def agent_runs_status(client, run_id: str) -> str:
    with client.app.state.pool.connection() as conn:
        return conn.execute("SELECT status FROM agent_runs WHERE run_id = %s", (run_id,)).fetchone()["status"]


def draft_waiting_at_gate_1(client, clock) -> dict[str, Any]:
    """Draf BRB-WNS-01 pada 8 Januari 2027 (d = 3) oleh graf dari lifespan, menunggu di Gate 1."""
    assert harvest_of(CODE) == date(2027, 1, 11)  # Fakta data seed, bukan bagian perilaku yang diuji.
    assert clock().date() == date(2027, 1, 8)
    run = start_run(client)
    assert run["status"] == "waiting_gate_1"
    assert run["trace_logs"][1]["step"] == "predict_harvest_stats"
    assert run["trace_logs"][1]["status"] == "ok"  # d = 3 berarti proceed.
    assert len(run["allocations"]) == 8  # Fakta data seed: 8 pembeli menguntungkan.
    return run


def test_restart_while_waiting_at_gate_1_still_checks_the_date(app_client, clock, sent_offers, monkeypatch):
    """Draf dibuat sebelum restart, persetujuan diproses instance baru sesudah tanggal panen lewat.

    Validasi_Kedua berjalan di instance baru dengan Hari_Ini_WIB saat persetujuan diproses
    (13 Januari 2027, d = -2), jadi run ditahan tanpa penawaran dan tanpa Telegram.
    """
    # Requirements 3.5 (juga 5.3, 6.3, 6.4)
    run = draft_waiting_at_gate_1(app_client, clock)
    run_id, config = run["run_id"], thread_config(run["run_id"])

    graph = restart_server(app_client, monkeypatch)
    # Instance baru melihat interrupt gate_1 yang sama dari checkpoint di PostgreSQL.
    assert pending(graph, config) == ["gate_1"]

    clock.set(day_at(CODE, -2))
    assert clock().date() == date(2027, 1, 13)
    response = gate_1(app_client, run_id)

    assert response.status_code == 200, response.text
    assert response.json() == {
        "run_id": run_id,
        "status": "rejected_uncertainty",
        "offers_dispatched": 0,
        "buyer_portal_url": None,
        "dispatched_at": None,
        "offers": [],
    }
    body = app_client.get(f"/api/agent/runs/{run_id}").json()
    assert body["status"] == "rejected_uncertainty"
    alert = body["uncertainty_alert"]
    assert alert["ticket_code"] == "VER-20270113-001"
    assert alert["action_required"] == "field_verification"
    assert (body["trace_logs"][-1]["step"], body["trace_logs"][-1]["status"]) == ("dispatch_offers_gate_1", "warning")
    assert (body["allocations"], body["route_geojson"]) == ([], None)

    values = graph.get_state(config).values
    window = values["sale_window"]
    assert (window["checked_at"], window["today"], window["days_to_harvest"], window["action"]) == (
        "gate_1", "2027-01-13", -2, "hold",
    )
    assert pending(graph, config) == []
    assert agent_runs_status(app_client, run_id) == "rejected_uncertainty"
    assert offer_rows(app_client, run_id) == (0, 0)
    assert sent_offers == []

    # Gate 1 sudah tertutup, dan approve ulang tidak membuat penawaran.
    again = gate_1(app_client, run_id)
    assert (again.status_code, again.json()["error_code"]) == (409, "INVALID_STATE_TRANSITION")
    assert offer_rows(app_client, run_id) == (0, 0)
    assert sent_offers == []


def test_restart_then_valid_approval_still_dispatches(app_client, clock, sent_offers, monkeypatch):
    """Pembanding: instance baru yang sama tetap mengirim penawaran bila waktu jual masih layak.

    Persetujuan pada 9 Januari 2027 (d = 2, warn) sampai ke dispatch_offers P4: satu putaran,
    8 penawaran tersimpan, dan 8 panggilan send_offer (spy, tidak ada pesan terkirim).
    """
    # Requirements 3.5 (juga 3.3)
    run = draft_waiting_at_gate_1(app_client, clock)
    run_id, config = run["run_id"], thread_config(run["run_id"])

    graph = restart_server(app_client, monkeypatch)
    assert pending(graph, config) == ["gate_1"]

    clock.set(day_at(CODE, 2))
    assert clock().date() == date(2027, 1, 9)
    response = gate_1(app_client, run_id)

    assert response.status_code == 200, response.text
    body = response.json()
    assert (body["status"], body["offers_dispatched"]) == ("waiting_buyer", 8)
    assert {o["buyer_id"] for o in body["offers"]} == {a["buyer_id"] for a in run["allocations"]}
    assert body["buyer_portal_url"].startswith("/buyer-reply/")

    values = graph.get_state(config).values
    window = values["sale_window"]
    assert (window["checked_at"], window["today"], window["days_to_harvest"], window["action"]) == (
        "gate_1", "2027-01-09", 2, "warn",
    )
    assert pending(graph, config) == ["wait_for_buyers"]
    assert agent_runs_status(app_client, run_id) == "waiting_buyer"
    assert offer_rows(app_client, run_id) == (1, 8)
    assert len(sent_offers) == 8
    assert {call["run_id"] for call in sent_offers} == {run_id}
    assert {call["buyer_id"] for call in sent_offers} == {a["buyer_id"] for a in run["allocations"]}


# Tugas 8.5: kompatibilitas checkpoint untuk rollback. Requirement 3.6


class LegacyAgentState(TypedDict, total=False):
    """Skema state main 7a34449: anotasi AgentState tanpa sale_window."""

    run_id: str
    thread_id: str
    status: AgentRunStatus
    goal: str
    plot_codes: list[str]
    trace_logs: list[dict[str, Any]]
    forecast: dict[str, Any] | None
    allocations: list[dict[str, Any]]
    route_geojson: dict[str, Any] | None
    uncertainty_alert: dict[str, Any] | None
    gate_1_decision: dict[str, Any] | None
    buyer_replies: list[dict[str, Any]]
    gate_2_decision: dict[str, Any] | None
    final_order: dict[str, Any] | None
    plan: dict[str, Any] | None
    plot: dict[str, Any] | None
    ndvi_series: list[dict[str, Any]]
    logistics: dict[str, Any] | None


def _main_after_prediction(state: LegacyAgentState) -> str:
    """Tiruan router main 7a34449: hanya forecast null atau tidak andal yang ke guardrail."""
    forecast = state.get("forecast")
    return "match_buyers_and_route" if forecast and forecast["is_reliable"] else "uncertainty_guardrail"


def _main_after_gate_1(state: LegacyAgentState) -> str:
    """Tiruan router main 7a34449: semua status selain cancelled ke dispatch_offers."""
    return END if state["status"] == "cancelled" else "dispatch_offers"


def _untyped(node):
    """Bungkus node tanpa anotasi tipe.

    LangGraph membaca anotasi parameter pertama node sebagai skema input node dan menambahkan
    channel skema itu ke graf. Method AgentNodes dianotasi AgentState, jadi tanpa pembungkus ini
    graf tiruan diam-diam mendapat channel sale_window lagi (diperiksa dengan probe langgraph 1.3.6).
    """

    def run(state):
        return node(state)

    return run


def build_legacy_graph(clock, flow, checkpointer):
    """Graf berskema main 7a34449 untuk menguji toleransi LangGraph terhadap channel di checkpoint.

    Ini tiruan main, bukan salinan kode main: skema state dan kedua router meniru main, sedangkan
    node diambil dari AgentNodes versi sekarang dengan nama node dan edge yang sama dengan graf.
    Nama node dan edge harus sama, karena id task dan id interrupt dihitung dari keduanya.
    Akibatnya Validasi_Kedua di dalam approval_gate_1 tetap berjalan di graf ini, dan kunci
    sale_window yang dikembalikan node dibuang LangGraph karena skemanya tidak punya channel itu.
    """
    nodes = AgentNodes(FakeRepo(), Planner(None), None, optimizer.LogisticsParams(), clock)
    builder = StateGraph(LegacyAgentState)
    builder.add_node("plan_goal", _untyped(nodes.plan_goal))
    builder.add_node("fetch_ndvi_timeseries", _untyped(nodes.fetch_ndvi_timeseries))
    builder.add_node("predict_harvest_stats", _untyped(nodes.predict_harvest_stats))
    builder.add_node("uncertainty_guardrail", _untyped(nodes.uncertainty_guardrail))
    builder.add_node("match_buyers_and_route", _untyped(nodes.match_buyers_and_route))
    builder.add_node("approval_gate_1", _untyped(nodes.approval_gate_1))
    builder.add_node("dispatch_offers", _untyped(flow.dispatch_offers))
    builder.add_node("await_buyer_replies", _untyped(flow.await_buyer_replies))
    builder.add_node("approval_gate_2", _untyped(nodes.approval_gate_2))
    # Pastikan skema graf tiruan benar-benar tanpa sale_window.
    assert "sale_window" not in builder.channels

    builder.add_edge(START, "plan_goal")
    builder.add_edge("plan_goal", "fetch_ndvi_timeseries")
    builder.add_edge("fetch_ndvi_timeseries", "predict_harvest_stats")
    builder.add_conditional_edges(
        "predict_harvest_stats", _main_after_prediction, ["match_buyers_and_route", "uncertainty_guardrail"]
    )
    builder.add_edge("uncertainty_guardrail", END)
    builder.add_edge("match_buyers_and_route", "approval_gate_1")
    builder.add_conditional_edges("approval_gate_1", _main_after_gate_1, ["dispatch_offers", END])
    builder.add_edge("dispatch_offers", "await_buyer_replies")
    builder.add_edge("await_buyer_replies", "approval_gate_2")
    builder.add_edge("approval_gate_2", END)
    return builder.compile(checkpointer=checkpointer)


@pytest.fixture
def saver(database_url, _tables):
    """PostgresSaver di database tes. Tabel checkpoint sudah dibuat fixture _tables (setup())."""
    from app.db import create_checkpointer, create_pool

    with create_pool(database_url) as pool:
        yield create_checkpointer(pool)


def stored_channels(saver, config) -> set[str]:
    """Nama channel yang benar-benar tersimpan di checkpoint terakhir, terlepas dari skema graf pembaca."""
    return set(saver.get_tuple(config).checkpoint["channel_values"])


def test_checkpoint_with_sale_window_resumes_under_schema_without_it(saver):
    """Arah rollback: checkpoint graf baru yang memuat sale_window dibaca dan di-resume graf berskema main.

    Sesudah rollback, kode main tidak punya Validasi_Kedua, jadi run yang sedang menunggu Gate 1
    kembali ke perilaku lama (design.md, Rencana rollback). Tiruan di sini memakai node versi
    sekarang, jadi persetujuan sengaja diproses saat d = 1 (warn), tanggal yang dikirim baik oleh
    main maupun oleh versi baru. Yang diuji adalah skema dan checkpoint: tidak ada galat, interrupt
    gate_1 ditemukan, dan run sampai ke dispatch_offers.
    """
    # Requirements 3.6
    # Bila AgentState mendapat kunci baru lagi, tiruan skema main di sini perlu ditinjau ulang.
    assert set(AgentState.__annotations__) - set(LegacyAgentState.__annotations__) == {"sale_window"}
    assert set(LegacyAgentState.__annotations__) <= set(AgentState.__annotations__)

    clock, new_flow = Clock(day_at(CODE, 3)), RecordingFlow()
    new_graph = build_graph(clock, new_flow, checkpointer=saver)
    snapshot, config = draft(new_graph, [CODE])
    assert snapshot.values["status"] == "waiting_gate_1"
    assert (snapshot.values["sale_window"]["checked_at"], snapshot.values["sale_window"]["action"]) == (
        "draft", "proceed",
    )
    assert "sale_window" in stored_channels(saver, config)

    legacy_flow = RecordingFlow()
    legacy = build_legacy_graph(clock, legacy_flow, saver)
    restored = legacy.get_state(config)
    assert restored.values["status"] == "waiting_gate_1"
    # Skema main tidak punya channel sale_window, jadi nilainya tidak terbaca. Kunci lain sama persis.
    assert "sale_window" not in restored.values
    assert restored.values == {k: v for k, v in snapshot.values.items() if k != "sale_window"}
    assert pending(legacy, config) == ["gate_1"]

    clock.set(day_at(CODE, 1))
    values = approve(legacy, config).values

    assert (values["status"], len(legacy_flow.dispatched), len(new_flow.dispatched), pending(legacy, config)) == (
        "waiting_gate_2", 1, 0, ["gate_2"],
    )
    assert legacy_flow.dispatched[0]["allocations"] == snapshot.values["allocations"]
    assert legacy_flow.dispatched[0]["forecast"] == snapshot.values["forecast"]
    assert "sale_window" not in values


@pytest.mark.parametrize(("d_approve", "held"), [(-2, True), (2, False)], ids=["lewat-2-hari", "2-hari-lagi"])
def test_legacy_checkpoint_without_sale_window_is_checked_by_new_graph(saver, d_approve, held):
    """Checkpoint berskema main (tanpa sale_window) di-resume graf baru: Validasi_Kedua tetap berjalan.

    Draf dibuat graf berskema main pada 8 Januari 2027 (d = 3). Graf baru memproses persetujuan:
    13 Januari (d = -2) ditahan tanpa dispatch, 9 Januari (d = 2) dikirim satu kali.
    """
    # Requirements 3.6
    clock, legacy_flow = Clock(day_at(CODE, 3)), RecordingFlow()
    legacy = build_legacy_graph(clock, legacy_flow, saver)
    snapshot, config = draft(legacy, [CODE])
    assert snapshot.values["status"] == "waiting_gate_1"
    assert "sale_window" not in snapshot.values
    assert "sale_window" not in stored_channels(saver, config)

    new_flow = RecordingFlow()
    graph = build_graph(clock, new_flow, checkpointer=saver)
    restored = graph.get_state(config)
    assert restored.values["status"] == "waiting_gate_1"
    assert restored.values.get("sale_window") is None
    assert pending(graph, config) == ["gate_1"]

    approve_day = day_at(CODE, d_approve)
    clock.set(approve_day)
    values = approve(graph, config).values

    window = values["sale_window"]
    assert (window["checked_at"], window["today"], window["days_to_harvest"]) == (
        "gate_1", approve_day.isoformat(), d_approve,
    )
    if held:
        assert approve_day == date(2027, 1, 13)
        assert (values["status"], len(new_flow.dispatched), len(legacy_flow.dispatched), pending(graph, config)) == (
            "rejected_uncertainty", 0, 0, [],
        )
        assert window["action"] == "hold"
        assert values["uncertainty_alert"]["ticket_code"] == "VER-20270113-001"
        assert (values["trace_logs"][-1]["step"], values["trace_logs"][-1]["status"]) == (
            "dispatch_offers_gate_1", "warning",
        )
        assert (values["allocations"], values["route_geojson"]) == ([], None)
    else:
        assert approve_day == date(2027, 1, 9)
        assert (values["status"], len(new_flow.dispatched), len(legacy_flow.dispatched), pending(graph, config)) == (
            "waiting_gate_2", 1, 0, ["gate_2"],
        )
        assert window["action"] == "warn"
        assert new_flow.dispatched[0]["allocations"] == snapshot.values["allocations"]
