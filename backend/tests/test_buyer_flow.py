"""Alur penawaran dari Gate 1 sampai pesanan terkunci, dengan dua pembeli."""

import json
import threading
import time
from concurrent.futures import ThreadPoolExecutor

import httpx
import pytest
from tests.mini_graph import KATERING, NOISY_PLOT, RM_SATE

from app.agent import buyer_flow
from app.agent.buyer_flow import continue_run


def start_run(client, plot_codes=None) -> str:
    response = client.post("/api/agent/runs", json={"goal": "uji", "plot_codes": plot_codes or []})
    return response.json()["run_id"]


def send_offers(client, run_id, **gate_1) -> dict[str, str]:
    """Setujui Gate 1 dan kembalikan {buyer_id: token}."""
    body = {"decision": "approve", **gate_1}
    response = client.post(f"/api/agent/runs/{run_id}/approve-gate-1", json=body)
    assert response.status_code == 200, response.text
    return {o["buyer_id"]: o["portal_path"].rsplit("/", 1)[1] for o in response.json()["offers"]}


def reply(client, token, action="accept", **extra):
    return client.post("/api/webhooks/buyer-reply", json={"offer_token": token, "action": action, **extra})


def status_of(client, run_id) -> str:
    return client.get(f"/api/agent/runs/{run_id}").json()["status"]


@pytest.fixture
def run(client):
    run_id = start_run(client)
    return run_id, send_offers(client, run_id)


def test_second_buyer_can_still_reply(client, run):
    """Masalah di kontrak lama: balasan pertama langsung memindahkan run ke Gate 2."""
    run_id, tokens = run
    assert reply(client, tokens[RM_SATE]).status_code == 200
    assert status_of(client, run_id) == "waiting_buyer"

    counter = reply(client, tokens[KATERING], "counter", agreed_kg=400, agreed_price_per_kg=33000)
    assert counter.status_code == 200
    assert status_of(client, run_id) == "waiting_gate_2"

    order = client.post(
        f"/api/agent/runs/{run_id}/approve-gate-2", json={"decision": "confirm_order"}
    ).json()["final_order"]
    assert order["total_volume_kg"] == 750
    assert order["total_value_idr"] == 350 * 33500 + 400 * 33000


def test_simultaneous_last_replies_reach_gate_2_once(client):
    for _ in range(5):
        run_id = start_run(client)
        tokens = send_offers(client, run_id)
        with ThreadPoolExecutor(2) as pool:
            responses = list(pool.map(lambda t: reply(client, t), tokens.values()))
        assert [r.status_code for r in responses] == [200, 200]
        run = client.get(f"/api/agent/runs/{run_id}").json()
        assert run["status"] == "waiting_gate_2"
        assert len(run["buyer_replies"]) == 2
        assert run["final_order"] is None


def test_buyer_actions_never_approve_gate_2(client, run):
    run_id, tokens = run
    for token in tokens.values():
        reply(client, token)
    # Balasan ulang, balasan berbeda, dan tombol lanjut ditekan lagi.
    for token in tokens.values():
        reply(client, token)
        reply(client, token, "decline")
    client.post(f"/api/agent/runs/{run_id}/continue")

    state = client.app.state
    with state.pool.connection() as conn:  # Seolah server mati sebelum mencatat resumed_at.
        conn.execute("UPDATE offer_rounds SET resumed_at = NULL WHERE run_id = %s", (run_id,))
    assert continue_run(state.pool, state.agent_graph, run_id) is True

    assert status_of(client, run_id) == "waiting_gate_2"


def test_stale_snapshot_cannot_approve_gate_2(client, run, monkeypatch):
    """Graf pindah ke Gate 2 tepat setelah statusnya dibaca: resume telat harus diabaikan."""
    run_id, tokens = run
    state = client.app.state
    old_snapshot = state.agent_graph.get_state({"configurable": {"thread_id": f"thread-{run_id}"}})
    for token in tokens.values():
        reply(client, token)
    with state.pool.connection() as conn:
        conn.execute("UPDATE offer_rounds SET resumed_at = NULL WHERE run_id = %s", (run_id,))

    with monkeypatch.context() as patch:
        patch.setattr(state.agent_graph, "get_state", lambda _config: old_snapshot)
        continue_run(state.pool, state.agent_graph, run_id)

    assert status_of(client, run_id) == "waiting_gate_2"


def test_round_closed_before_graph_waits_still_stops_at_gate_2(client, monkeypatch):
    """Semua pembeli membalas saat notifikasi masih dikirim, sebelum graf sampai ke interrupt."""
    from app.offers import service

    original = service.create_offers

    def create_and_reply_immediately(pool, **kwargs):
        offers = original(pool, **kwargs)
        for offer in offers:
            assert reply(client, offer["token"]).status_code == 200
        return offers

    monkeypatch.setattr(service, "create_offers", create_and_reply_immediately)
    run_id = start_run(client)
    client.post(f"/api/agent/runs/{run_id}/approve-gate-1", json={"decision": "approve"})
    run = client.get(f"/api/agent/runs/{run_id}").json()
    assert run["status"] == "waiting_gate_2"
    assert len(run["buyer_replies"]) == 2
    assert run["final_order"] is None


def test_many_runs_continue_at_once(client, monkeypatch):
    """Lebih banyak run yang lanjut bersamaan daripada koneksi di pool (10)."""
    runs = {run_id: send_offers(client, run_id) for run_id in (start_run(client) for _ in range(12))}
    for tokens in runs.values():
        reply(client, tokens[RM_SATE])

    graph = client.app.state.agent_graph
    get_state = graph.get_state

    def slow_get_state(config):  # Beri waktu supaya semua pemanggil benar-benar tumpang tindih.
        time.sleep(0.1)
        return get_state(config)

    monkeypatch.setattr(graph, "get_state", slow_get_state)
    started = time.monotonic()
    # Tiap balasan terakhir dikirim dua kali, seperti tombol yang tertekan dua kali.
    last_tokens = [tokens[KATERING] for tokens in runs.values()] * 2
    with ThreadPoolExecutor(len(last_tokens)) as pool:
        responses = list(pool.map(lambda t: reply(client, t), last_tokens))

    assert {r.status_code for r in responses} == {200}
    assert time.monotonic() - started < 20  # Pool yang macet baru menyerah setelah 30 detik.
    assert {status_of(client, run_id) for run_id in runs} == {"waiting_gate_2"}


def test_last_reply_just_before_graph_waits(client, monkeypatch):
    """Balasan terakhir masuk setelah node memeriksa putaran, sebelum interrupt() tersimpan."""
    from app.offers import service

    is_round_closed = service.is_round_closed
    senders = []

    def check_then_everyone_replies(pool, run_id):
        closed = is_round_closed(pool, run_id)
        if not senders:
            with pool.connection() as conn:
                rows = conn.execute("SELECT token FROM offers WHERE run_id = %s", (run_id,)).fetchall()
            for row in rows:
                senders.append(threading.Thread(target=reply, args=(client, row["token"])))
                senders[-1].start()
            while not is_round_closed(pool, run_id):
                time.sleep(0.02)
            time.sleep(0.2)
        return closed

    monkeypatch.setattr(service, "is_round_closed", check_then_everyone_replies)
    run_id = start_run(client)
    client.post(f"/api/agent/runs/{run_id}/approve-gate-1", json={"decision": "approve"})
    for sender in senders:
        sender.join()

    assert status_of(client, run_id) == "waiting_gate_2"


def test_admin_continues_without_waiting(client, run):
    run_id, tokens = run
    reply(client, tokens[RM_SATE])
    offers = client.post(f"/api/agent/runs/{run_id}/continue").json()
    assert offers["can_continue"] is False
    assert status_of(client, run_id) == "waiting_gate_2"

    late = reply(client, tokens[KATERING])
    assert (late.status_code, late.json()["error_code"]) == (409, "OFFER_CLOSED")
    assert client.get(f"/api/offers/{tokens[KATERING]}").json()["state"] == "closed"


def test_run_recovers_when_resume_failed(client, run, monkeypatch):
    run_id, tokens = run
    graph = client.app.state.agent_graph

    def broken(*_args, **_kwargs):
        raise RuntimeError("database putus")

    reply(client, tokens[RM_SATE])
    with monkeypatch.context() as patch:
        patch.setattr(buyer_flow, "RETRY_DELAYS_SECONDS", (0, 0))
        patch.setattr(graph, "invoke", broken)
        assert reply(client, tokens[KATERING]).status_code == 200  # Pembeli tetap melihat berhasil.
    assert status_of(client, run_id) == "waiting_buyer"

    assert client.post(f"/api/agent/runs/{run_id}/continue").status_code == 200
    assert status_of(client, run_id) == "waiting_gate_2"


def test_run_continues_by_itself_after_a_brief_failure(client, run, monkeypatch):
    run_id, tokens = run
    graph = client.app.state.agent_graph
    invoke = graph.invoke
    attempts = []

    def fails_once(*args, **kwargs):
        attempts.append(1)
        if len(attempts) == 1:
            raise RuntimeError("database putus sebentar")
        return invoke(*args, **kwargs)

    reply(client, tokens[RM_SATE])
    monkeypatch.setattr(graph, "invoke", fails_once)
    reply(client, tokens[KATERING])
    assert status_of(client, run_id) == "waiting_gate_2"


def test_reply_is_final_but_retry_is_safe(client, run):
    _, tokens = run
    token = tokens[RM_SATE]
    first = reply(client, token, buyer_note="Kirim pagi").json()
    assert reply(client, token).json()["offer"] == first["offer"]
    changed = reply(client, token, "decline")
    assert (changed.status_code, changed.json()["error_code"]) == (409, "OFFER_ALREADY_REPLIED")


def test_accept_ignores_numbers_from_browser(client, run):
    _, tokens = run
    response = reply(client, tokens[RM_SATE], agreed_kg=350, agreed_price_per_kg=1)
    assert response.json()["offer"]["reply"]["agreed_price_per_kg"] == 33500


@pytest.mark.parametrize(
    ("body", "error_code"),
    [
        ({"agreed_kg": 351, "agreed_price_per_kg": 30000}, "QUANTITY_ABOVE_OFFER"),
        ({"agreed_kg": 0, "agreed_price_per_kg": 30000}, "VALIDATION_ERROR"),
        ({"agreed_kg": 0.001, "agreed_price_per_kg": 30000}, "VALIDATION_ERROR"),
        ({"agreed_kg": 100, "agreed_price_per_kg": -5}, "VALIDATION_ERROR"),
        ({}, "VALIDATION_ERROR"),
    ],
)
def test_invalid_counter_is_rejected(client, run, body, error_code):
    _, tokens = run
    response = reply(client, tokens[RM_SATE], "counter", **body)
    assert (response.status_code, response.json()["error_code"]) == (422, error_code)
    assert client.get(f"/api/offers/{tokens[RM_SATE]}").json()["state"] == "open"


def test_offer_expires(client, run):
    run_id, tokens = run
    with client.app.state.pool.connection() as conn:
        conn.execute("UPDATE offer_rounds SET expires_at = now() WHERE run_id = %s", (run_id,))
    response = reply(client, tokens[RM_SATE])
    assert (response.status_code, response.json()["error_code"]) == (410, "OFFER_EXPIRED")


def test_buyer_only_sees_own_offer(client, run):
    run_id, tokens = run
    body = client.get(f"/api/offers/{tokens[RM_SATE]}").text
    for secret in (run_id, KATERING, "Katering Bahari", tokens[KATERING], "margin"):
        assert secret not in body
    assert client.get(f"/api/offers/{run_id}").status_code == 404


def test_offer_uses_terms_edited_at_gate_1(client):
    run_id = start_run(client)
    edits = [{"buyer_id": RM_SATE, "allocated_kg": 300, "offer_price_per_kg": 34000}]
    tokens = send_offers(client, run_id, edited_allocations=edits)
    offer = client.get(f"/api/offers/{tokens[RM_SATE]}").json()
    assert (offer["offered_kg"], offer["offered_price_per_kg"]) == (300, 34000)


def test_buyer_can_counter_price_for_the_full_decimal_quantity(client):
    run_id = start_run(client)
    edits = [{"buyer_id": RM_SATE, "allocated_kg": 250.55, "offer_price_per_kg": 34000}]
    tokens = send_offers(client, run_id, edited_allocations=edits)
    response = reply(client, tokens[RM_SATE], "counter", agreed_kg=250.55, agreed_price_per_kg=33000)
    assert response.status_code == 200, response.text
    assert response.json()["offer"]["reply"]["agreed_kg"] == 250.55


def test_dispatch_is_idempotent(client, run):
    run_id, tokens = run
    state = client.app.state.agent_graph.get_state(
        {"configurable": {"thread_id": f"thread-{run_id}"}}
    ).values
    from app.agent.buyer_flow import BuyerFlow
    from app.offers.notifier import TelegramNotifier

    BuyerFlow(client.app.state.pool, TelegramNotifier("", "", ""), 72).dispatch_offers(state)
    offers = client.get(f"/api/agent/runs/{run_id}/offers").json()["offers"]
    assert {o["buyer_id"]: o["portal_path"].rsplit("/", 1)[1] for o in offers} == tokens


def test_admin_can_exclude_a_buyer_at_gate_2(client, run):
    run_id, tokens = run
    reply(client, tokens[RM_SATE], "counter", agreed_kg=350, agreed_price_per_kg=1000)
    reply(client, tokens[KATERING])
    order = client.post(
        f"/api/agent/runs/{run_id}/approve-gate-2",
        json={"decision": "confirm_order", "excluded_buyer_ids": [RM_SATE]},
    ).json()["final_order"]
    assert [item["buyer_id"] for item in order["items"]] == [KATERING]


def test_uncertain_forecast_sends_no_offers(client):
    run_id = start_run(client, [NOISY_PLOT])
    assert status_of(client, run_id) == "rejected_uncertainty"
    assert client.get(f"/api/agent/runs/{run_id}/offers").status_code == 404


def test_only_delivered_offers_are_marked_as_notified(client, run):
    run_id, tokens = run
    state = client.app.state.agent_graph.get_state(
        {"configurable": {"thread_id": f"thread-{run_id}"}}
    ).values
    from app.agent.buyer_flow import BuyerFlow
    from app.offers.notifier import TelegramNotifier

    def answer(request):
        failed = tokens[RM_SATE] in json.loads(request.content)["text"]
        return httpx.Response(500 if failed else 200)

    notifier = TelegramNotifier("token", "1", "", transport=httpx.MockTransport(answer))
    BuyerFlow(client.app.state.pool, notifier, 72).dispatch_offers(state)
    offers = client.get(f"/api/agent/runs/{run_id}/offers").json()["offers"]
    assert {o["buyer_id"]: o["notified"] for o in offers} == {b: b != RM_SATE for b in tokens}
