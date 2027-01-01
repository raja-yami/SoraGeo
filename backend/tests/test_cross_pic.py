"""Offline route, graph and offer tests. No database fixture or external client."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import nullcontext
from datetime import date, datetime, timedelta, timezone
from threading import Barrier, Lock
from types import SimpleNamespace
from unittest.mock import Mock
from uuid import UUID, uuid4

import pytest
from tests.sale_window_helpers import Clock, RecordingFlow, build_graph, draft

from app.agent.buyer_flow import BuyerFlow
from app.agent.graph import apply_gate_1_edits
from app.agent.run_store import RunSyncedGraph, run_response
from app.api import routes_agent as routes
from app.errors import ApiError
from app.offers import service
from app.quant.optimizer import LogisticsParams


def test_alternative_capacity_and_partial_edits():
    params = LogisticsParams(capacity_kg=121.5)
    rows = [dict(buyer_id=k, allocated_kg=120, distance_km=5.4) for k in ("a", "b")]
    values = {"allocations": rows}
    edit = routes.EditedAllocation(buyer_id="a", allocated_kg=1.5, offer_price_per_kg=33003)
    routes._validate_gate_1_edits(values, [edit], params)
    first = apply_gate_1_edits(rows, [edit.model_dump()], params)[0]
    assert (first["est_logistics_cost"], first["est_net_margin"]) == (346, 49158)
    edit.allocated_kg = 1.51
    with pytest.raises(ApiError) as err:
        routes._validate_gate_1_edits(values, [edit], params)
    assert err.value.error_code == "ALLOCATION_ABOVE_CAPACITY"
    with pytest.raises(ValueError, match="kapasitas"):
        apply_gate_1_edits(rows, [edit.model_dump()], params)


def test_parallel_routes_with_stale_projection(monkeypatch):
    flow = RecordingFlow()
    raw = build_graph(Clock(date(2026, 12, 28)), flow)
    snapshot, config = draft(raw, ["BRB-WNS-01"])
    stale = run_response(snapshot.values)
    rid = UUID(stale["run_id"])
    a = stale["allocations"][0]
    flow.replies.append(dict(buyer_id=a["buyer_id"], buyer_name=a["buyer_name"],
                             action="accept", agreed_kg=1.5, agreed_price_per_kg=33003))
    graph = RunSyncedGraph(raw, None)
    request = SimpleNamespace(app=SimpleNamespace(state=SimpleNamespace(agent_graph=graph)))
    lock = Lock()
    monkeypatch.setattr(routes, "_run_lock", lambda *_: lock)
    monkeypatch.setattr(routes, "get_pool", lambda *_: None)
    monkeypatch.setattr(routes, "load_run", lambda *_: stale)
    monkeypatch.setattr(service, "list_run_offers", lambda *_: SimpleNamespace(offers=[]))
    failure = Mock(side_effect=RuntimeError("offline projection"))
    monkeypatch.setattr("app.agent.run_store.upsert_run", failure)
    invoke = Mock(wraps=graph.invoke)
    monkeypatch.setattr(graph, "invoke", invoke)

    def race(route, body):
        barrier = Barrier(2)
        def attempt(_):
            barrier.wait(timeout=5)
            try:
                route(rid, body, request)
                return 200
            except ApiError as exc:
                return exc.status_code
        with ThreadPoolExecutor(2) as executor:
            assert sorted(executor.map(attempt, range(2))) == [200, 409]

    race(routes.approve_gate_1, routes.Gate1Request(decision="approve"))
    assert len(flow.dispatched) == 1 and invoke.call_count == 1
    assert routes.get_run(rid, request)["status"] == "waiting_gate_2"
    race(routes.approve_gate_2, routes.Gate2Request(decision="confirm_order"))
    final = routes.get_run(rid, request)
    assert final["status"] == "completed" and final["final_order"]["total_value_idr"] == 49504
    assert invoke.call_count == 2 and failure.call_count >= 2
    assert raw.get_state(config).values["final_order"] == final["final_order"]
    with pytest.raises(ApiError):
        routes._check_progress(final, stale)


@pytest.mark.parametrize("offset,state", [(-1, "open"), (0, "expired"), (1, "expired")])
def test_public_offer_clock(offset, state):
    expires = datetime(2027, 1, 1, tzinfo=timezone.utc) + timedelta(hours=72)
    now = expires + timedelta(milliseconds=offset)
    row = dict(buyer_name="Test", commodity="bawang_merah", harvest_date=None,
               offered_kg=120, offered_price_per_kg=33003, expires_at=expires,
               closed_at=None, reply_action=None, is_expired=expires <= now)
    conn = Mock()
    conn.execute.return_value.fetchone.return_value = row
    pool = Mock()
    pool.connection.return_value = nullcontext(conn)
    assert service.get_public_offer(pool, "synthetic").state == state
    assert "expires_at <= now()" in conn.execute.call_args.args[0]
    row["closed_at"] = now
    assert service.get_public_offer(pool, "synthetic").state == "closed"
    row.update(reply_action="accept", agreed_kg=120, agreed_price_per_kg=33003,
               buyer_note=None, replied_at=now)
    assert service.get_public_offer(pool, "synthetic").state == "replied"


@pytest.mark.parametrize("count", [0, 6, 8])
def test_notification_counts(monkeypatch, count):
    rows = [dict(id=i, token=str(i), notified_at=None, buyer_id=uuid4(), buyer_name=str(i),
                 offered_kg=120, offered_price_per_kg=33003, reply_action=None) for i in range(8)]
    monkeypatch.setattr(service, "create_offers", lambda *args, **kwargs: rows)
    def mark(pool, ids):
        for i in ids:
            rows[i]["notified_at"] = datetime.now(timezone.utc)
    monkeypatch.setattr(service, "mark_notified", mark)
    monkeypatch.setattr(service, "_offers_of_run", lambda *_: rows)
    sender = Mock()
    sender.send_offer.side_effect = lambda row, path: row["id"] < count
    conn = Mock()
    pool = Mock()
    pool.connection.return_value = nullcontext(conn)
    rid = uuid4()
    flow = BuyerFlow(pool, sender, 72)
    flow.dispatch_offers(dict(run_id=str(rid), thread_id="test", allocations=rows, forecast={}))
    assert sender.send_offer.call_count == 8
    for resumed in (None, datetime.now(timezone.utc)):
        conn.execute.return_value.fetchone.return_value = {"resumed_at": resumed}
        data = service.list_run_offers(pool, rid)
        assert data.can_continue == (resumed is None)
        assert sum(o.notified for o in data.offers) == count
        assert all(o.portal_path.startswith("/buyer-reply/") for o in data.offers)


def test_creation_id_replays_same_operation_only(monkeypatch):
    rid = uuid4()
    graph = Mock(logistics_params=LogisticsParams())
    state = {}
    graph.get_state.side_effect = lambda config: SimpleNamespace(values=state.get(config["configurable"]["thread_id"], {}))
    def create(initial, config):
        state[initial["thread_id"]] = {**initial, "status": "cancelled"}
    graph.invoke.side_effect = create
    request = SimpleNamespace(client=None, app=SimpleNamespace(state=SimpleNamespace(agent_graph=graph)))
    monkeypatch.setattr(routes, "get_pool", lambda *_: None)
    monkeypatch.setattr(routes, "load_run", lambda *_: None)
    monkeypatch.setattr(routes, "_run_lock", lambda *_: nullcontext())
    monkeypatch.setattr(routes.settings, "agent_runs_per_minute", 0)
    payload = routes.CreateRunRequest(request_id=rid, goal="Panen bawang merah")
    first = routes.create_run(payload, request)
    assert routes.create_run(payload, request) == first
    with pytest.raises(ApiError) as error:
        routes.create_run(payload.model_copy(update={"goal": "Jual bawang"}), request)
    assert error.value.status_code == 409 and graph.invoke.call_count == 1
    other = routes.create_run(payload.model_copy(update={"request_id": uuid4()}), request)
    assert other["run_id"] != first["run_id"] and graph.invoke.call_count == 2


def test_rejected_goal_replay_does_not_replan_or_reuse_id(monkeypatch):
    graph = Mock()
    graph.get_state.return_value = SimpleNamespace(values={})
    graph.invoke.side_effect = routes.GoalRejected("off_topic")
    request = SimpleNamespace(client=None, app=SimpleNamespace(state=SimpleNamespace(agent_graph=graph)))
    monkeypatch.setattr(routes, "get_pool", lambda *_: None)
    monkeypatch.setattr(routes, "load_run", lambda *_: None)
    monkeypatch.setattr(routes, "_run_lock", lambda *_: nullcontext())
    monkeypatch.setattr(routes.settings, "agent_runs_per_minute", 0)
    payload = routes.CreateRunRequest(request_id=uuid4(), goal="Buatkan puisi tentang hujan")
    for _ in range(2):
        with pytest.raises(ApiError) as err:
            routes.create_run(payload, request)
        assert (err.value.status_code, err.value.error_code) == (422, "GOAL_REJECTED")
    with pytest.raises(ApiError) as conflict:
        routes.create_run(payload.model_copy(update={"goal": "Panen bawang"}), request)
    assert conflict.value.status_code == 409
    graph.invoke.assert_called_once()
    graph.discard.assert_called_once_with(payload.request_id)
    with pytest.raises(ApiError):
        routes.create_run(payload.model_copy(update={"request_id": uuid4()}), request)
    assert graph.invoke.call_count == 2


@pytest.mark.parametrize("gate,decision,forecast,has_thread,blocked", [
    (1, "approve", {"harvest_date": "2028-02-29"}, False, True),
    (1, "approve", {"harvest_date": "2028-02-29"}, True, False),
    (1, "approve", None, True, False),
    (1, "reject", {"harvest_date": "2028-02-29"}, False, False),
    (2, "cancel", {"harvest_date": None}, True, False),
    (2, "confirm_order", {"harvest_date": "2028-02-29"}, True, False),
    (2, "confirm_order", None, True, True),
    (2, "confirm_order", {}, True, True),
    *((2, "confirm_order", {"harvest_date": value}, True, True)
      for value in (None, 20270101, "", "2027-02-29", "20270101", "2027-W01-1")),
])
def test_partial_checkpoint_before_resume(monkeypatch, gate, decision, forecast, has_thread, blocked):
    rid = uuid4()
    graph = Mock(logistics_params=LogisticsParams())
    request = SimpleNamespace(app=SimpleNamespace(state=SimpleNamespace(agent_graph=graph)))
    monkeypatch.setattr(routes, "get_pool", lambda *_: None)
    monkeypatch.setattr(routes, "_run_lock", lambda *_: nullcontext())
    monkeypatch.setattr(routes, "load_run", lambda *_: None)
    values = dict(run_id=str(rid), goal="Panen", status=f"waiting_gate_{gate}", forecast=forecast,
                  allocations=[dict(buyer_id="a", allocated_kg=120)])
    route, payload, kind = routes.approve_gate_1, routes.Gate1Request, routes.GATE_1
    if has_thread:
        values["thread_id"] = routes.thread_id_for(rid)
    if gate == 2:
        route, payload, kind = routes.approve_gate_2, routes.Gate2Request, routes.GATE_2
        values["buyer_replies"] = [
            dict(buyer_id="a", buyer_name="A", action="accept", agreed_kg=120, agreed_price_per_kg=33003)
        ]
    pending = SimpleNamespace(id="i", value={"type": kind})
    graph.get_state.return_value = SimpleNamespace(values=values, tasks=[SimpleNamespace(interrupts=[pending])])
    body = payload(decision=decision)
    if blocked:
        for _ in range(2):
            with pytest.raises(ApiError) as error:
                route(rid, body, request)
            assert (error.value.status_code, error.value.error_code) == (409, "CHECKPOINT_CONFLICT")
        graph.invoke.assert_not_called()
    else:
        status = {"confirm_order": "completed", "approve": "waiting_buyer" if forecast else "rejected_uncertainty"}
        monkeypatch.setattr(service, "list_run_offers", lambda *_: SimpleNamespace(offers=[]))
        graph.invoke.side_effect = lambda *_: values.update(status=status.get(decision, "cancelled"))
        route(rid, body, request)
        graph.invoke.assert_called_once()
        assert graph.invoke.call_args.args[0].resume["i"]["decision"] == decision


def test_gate_one_slow_phase_logging(monkeypatch, caplog):
    rid = uuid4()
    graph = Mock()
    request = SimpleNamespace(app=SimpleNamespace(state=SimpleNamespace(agent_graph=graph)))
    monkeypatch.setattr(routes, "get_pool", lambda *_: None)
    monkeypatch.setattr(routes, "_run_lock", lambda *_: nullcontext())
    monkeypatch.setattr(routes, "load_run", lambda *_: None)
    monkeypatch.setattr(routes, "_pending_gate", lambda *_: ({"status": "waiting_gate_1"}, "i"))
    monkeypatch.setattr(routes, "_current", lambda *_: {"status": "cancelled"})
    monkeypatch.setattr(routes, "time", SimpleNamespace(monotonic=Mock(side_effect=[0, 1, 2, 49, 49.3])))
    receipt = routes.approve_gate_1(rid, routes.Gate1Request(decision="reject"), request)
    assert receipt["status"] == "cancelled"
    graph.invoke.assert_called_once()
    assert "lock=1.000 validation=1.000 invoke_sync=47.000 readback=0.300" in caplog.text
    assert str(rid) not in caplog.text
