"""Integrasi validasi tanggal panen lewat API (spec p1-day2-sale-window-review, tugas 8.1-8.3).

Tes memakai app.main asli: graf produksi dari create_agent_graph, BuyerFlow P4, PostgreSQL lokal
(TEST_DATABASE_URL), dan sinkron agent_runs. Gemini, OSRM, dan Telegram sungguhan tidak dipakai:
conftest mengosongkan kuncinya, dan TelegramNotifier.send_offer diganti spy yang tidak memanggil
jaringan. Jam agen disematkan lewat app.agent.graph.now_wib, jadi tes tidak bergantung pada
tanggal sistem. Tanggal dihitung dari perkiraan panen app/quant (harvest_of, day_at), dan fakta
data seed yang dipakai ikut diperiksa dengan assert.
"""

from datetime import date

import pytest
from tests.sale_window_helpers import Clock, day_at, harvest_of, pending, steps

from app.agent.run_store import thread_config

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
GATE_1_KEYS = {"run_id", "status", "offers_dispatched", "buyer_portal_url", "dispatched_at", "offers"}
DEFAULT_GOAL = "Bawang merah kami siap panen kapan dan jual ke siapa?"


@pytest.fixture(autouse=True)
def clock(monkeypatch) -> Clock:
    """Jam agen untuk semua tes di berkas ini. Bawaan 28 Desember 2026 09.00 WIB.

    create_agent_graph tidak menerima clock, jadi jam produksinya (_wib_now) membaca now_wib dari
    modul app.agent.graph setiap kali dipanggil. Tes mengganti tanggal dengan clock.set(...).
    """
    fixed = Clock(date(2026, 12, 28))
    monkeypatch.setattr("app.agent.graph.now_wib", fixed)
    return fixed


@pytest.fixture(autouse=True)
def sent(monkeypatch) -> list[tuple[str, str, str]]:
    """Spy TelegramNotifier.send_offer: catat (run_id, buyer_id, portal path) tanpa jaringan.

    Dipasang di kelas, jadi berlaku juga untuk notifier yang sudah dibuat lifespan app.main.
    Mengembalikan False seperti Telegram yang tidak aktif, sehingga notified_at tidak diisi.
    """
    calls: list[tuple[str, str, str]] = []

    def spy(self, offer, path):
        calls.append((str(offer["run_id"]), str(offer["buyer_id"]), path))
        return False

    monkeypatch.setattr("app.offers.notifier.TelegramNotifier.send_offer", spy)
    return calls


def start(client, plot: str, goal: str = DEFAULT_GOAL) -> dict:
    response = client.post("/api/agent/runs", json={"goal": goal, "plot_codes": [plot]})
    assert response.status_code == 200, response.text
    return response.json()


def gate_1(client, run_id: str, decision: str = "approve"):
    return client.post(f"/api/agent/runs/{run_id}/approve-gate-1", json={"decision": decision})


def gate_2(client, run_id: str):
    return client.post(f"/api/agent/runs/{run_id}/approve-gate-2", json={"decision": "confirm_order"})


def get_run(client, run_id: str) -> dict:
    response = client.get(f"/api/agent/runs/{run_id}")
    assert response.status_code == 200, response.text
    return response.json()


def rows(client, run_id: str) -> tuple[int, int]:
    """(jumlah baris offer_rounds, jumlah baris offers) untuk run itu."""
    with client.app.state.pool.connection() as conn:
        rounds = conn.execute("SELECT count(*) AS n FROM offer_rounds WHERE run_id = %s", (run_id,)).fetchone()
        offers = conn.execute("SELECT count(*) AS n FROM offers WHERE run_id = %s", (run_id,)).fetchone()
    return rounds["n"], offers["n"]


def db_status(client, run_id: str) -> str | None:
    with client.app.state.pool.connection() as conn:
        row = conn.execute("SELECT status FROM agent_runs WHERE run_id = %s", (run_id,)).fetchone()
    return None if row is None else row["status"]


def waiting(client, run_id: str) -> list[str]:
    return pending(client.app.state.agent_graph, thread_config(run_id))


def assert_conflict(response, current_status: str) -> None:
    assert response.status_code == 409, response.text
    body = response.json()
    assert body["error_code"] == "INVALID_STATE_TRANSITION"
    assert body["detail"] == {"current_status": current_status}


def assert_no_offers_endpoint(client, run_id: str) -> None:
    response = client.get(f"/api/agent/runs/{run_id}/offers")
    assert (response.status_code, response.json()["error_code"]) == (404, "OFFERS_NOT_FOUND")


def test_case_a_api_holds_past_harvest_without_offers_or_telegram(app_client, clock, sent):
    """Kasus A: BRB-WNS-05 diminta 2 Jan 2027, tiga hari sesudah perkiraan panen.

    Requirements 5.4, 5.5, 6.3, 6.4: POST /runs membalas 200 rejected_uncertainty, kedua gerbang
    membalas 409, dan tidak ada offer_rounds, offers, atau panggilan Telegram.
    """
    code = "BRB-WNS-05"
    assert harvest_of(code) == date(2026, 12, 30)  # Fakta data seed.
    clock.set(day_at(code, -3))
    assert clock().date() == date(2027, 1, 2)

    run = start(app_client, code, goal="Jual panen BRB-WNS-05 ke pembeli")
    run_id = run["run_id"]
    assert set(run) == RUN_KEYS
    assert run["status"] == "rejected_uncertainty"
    assert run["allocations"] == [] and run["route_geojson"] is None
    assert run["forecast"]["is_reliable"] is True
    assert (run["forecast"]["plot_code"], run["forecast"]["harvest_date"]) == (code, "2026-12-30")

    alert = run["uncertainty_alert"]
    assert alert["action_required"] == "field_verification"
    assert alert["ticket_code"] == "VER-20270102-005"
    assert "sudah lewat 3 hari" in alert["reason"]
    assert "Belum diketahui apakah" in alert["reason"]
    assert steps(run) == [("fetch_ndvi_timeseries", "ok"), ("predict_harvest_stats", "warning")]
    assert {log["step"] for log in run["trace_logs"]} <= CONTRACT_STEPS
    assert waiting(app_client, run_id) == []

    assert get_run(app_client, run_id) == run
    assert db_status(app_client, run_id) == "rejected_uncertainty"
    assert_no_offers_endpoint(app_client, run_id)
    assert_conflict(gate_1(app_client, run_id), "rejected_uncertainty")
    assert_conflict(gate_2(app_client, run_id), "rejected_uncertainty")

    assert rows(app_client, run_id) == (0, 0)
    assert sent == []


def test_case_b_api_rechecks_date_at_gate_1_and_sends_nothing(app_client, clock, sent):
    """Kasus B: draf BRB-WNS-01 dibuat 10 Jan 2027 (1 hari lagi), disetujui 17 Jan 2027 (lewat 6 hari).

    Requirements 5.2, 5.3, 5.5, 6.3, 6.4, 6.5: approve-gate-1 membalas 200 rejected_uncertainty tanpa
    penawaran, approve ulang dan Gate 2 membalas 409, dan tidak ada efek samping penawaran.
    """
    code = "BRB-WNS-01"
    assert harvest_of(code) == date(2027, 1, 11)  # Fakta data seed.
    clock.set(day_at(code, 1))
    assert clock().date() == date(2027, 1, 10)

    draft = start(app_client, code)
    run_id = draft["run_id"]
    assert draft["status"] == "waiting_gate_1"
    assert draft["forecast"]["harvest_date"] == "2027-01-11"
    assert len(draft["allocations"]) == 8
    assert steps(draft)[1] == ("predict_harvest_stats", "warning")  # warn: panen 1 hari lagi.
    assert waiting(app_client, run_id) == ["gate_1"]

    clock.set(day_at(code, -6))
    assert clock().date() == date(2027, 1, 17)
    response = gate_1(app_client, run_id)
    assert response.status_code == 200, response.text
    assert set(response.json()) == GATE_1_KEYS
    assert response.json() == {
        "run_id": run_id,
        "status": "rejected_uncertainty",
        "offers_dispatched": 0,
        "buyer_portal_url": None,
        "dispatched_at": None,
        "offers": [],
    }

    run = get_run(app_client, run_id)
    assert set(run) == RUN_KEYS
    assert run["status"] == "rejected_uncertainty"
    assert run["forecast"] == draft["forecast"]
    assert run["allocations"] == [] and run["route_geojson"] is None
    alert = run["uncertainty_alert"]
    assert alert["action_required"] == "field_verification"
    assert alert["ticket_code"] == "VER-20270117-001"
    assert alert["reason"].startswith("Gate 1 disetujui pada 17 Januari 2027")
    assert steps(run)[-1] == ("dispatch_offers_gate_1", "warning")
    assert {log["step"] for log in run["trace_logs"]} <= CONTRACT_STEPS
    assert db_status(app_client, run_id) == "rejected_uncertainty"
    assert waiting(app_client, run_id) == []

    assert_conflict(gate_1(app_client, run_id), "rejected_uncertainty")
    assert_conflict(gate_2(app_client, run_id), "rejected_uncertainty")
    assert_no_offers_endpoint(app_client, run_id)
    assert rows(app_client, run_id) == (0, 0)
    assert sent == []


def test_case_b_reject_after_harvest_still_cancels(app_client, clock, sent):
    """Operator tetap bisa menolak draf yang tanggal panennya sudah lewat (Requirement 3.4)."""
    code = "BRB-WNS-01"
    clock.set(day_at(code, 1))
    run_id = start(app_client, code)["run_id"]

    clock.set(day_at(code, -6))
    response = gate_1(app_client, run_id, decision="reject")
    assert response.status_code == 200, response.text
    body = response.json()
    assert (body["status"], body["offers_dispatched"], body["offers"]) == ("cancelled", 0, [])
    assert (body["buyer_portal_url"], body["dispatched_at"]) == (None, None)

    run = get_run(app_client, run_id)
    assert run["status"] == "cancelled"
    assert steps(run)[-1] == ("dispatch_offers_gate_1", "warning")
    assert db_status(app_client, run_id) == "cancelled"
    assert rows(app_client, run_id) == (0, 0)
    assert sent == []


@pytest.mark.parametrize(
    ("draft_days", "approve_days", "predict_status"),
    [
        (14, 2, "ok"),  # Draf 28 Des 2026, disetujui 9 Jan 2027 (warn di Gate 1).
        (0, 0, "warning"),  # Draf dan persetujuan pada hari perkiraan panen (K2: warn tetap lanjut).
    ],
    ids=["draft_28_des_approve_9_jan", "draft_and_approve_on_harvest_day"],
)
def test_warn_at_gate_1_still_sends_one_set_of_offers(
    app_client, clock, sent, draft_days, approve_days, predict_status
):
    """warn di Validasi_Kedua tetap mengirim tepat satu set penawaran (Requirements 3.3, 6.5).

    Approve ulang membalas 409 tanpa menambah baris offer_rounds, offers, atau panggilan Telegram.
    """
    code = "BRB-WNS-01"
    clock.set(day_at(code, draft_days))
    draft = start(app_client, code)
    run_id = draft["run_id"]
    assert draft["status"] == "waiting_gate_1"
    assert steps(draft)[1] == ("predict_harvest_stats", predict_status)
    allocations = draft["allocations"]
    assert len(allocations) == 8

    clock.set(day_at(code, approve_days))
    response = gate_1(app_client, run_id)
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["status"] == "waiting_buyer"
    assert body["offers_dispatched"] == len(allocations) == 8
    assert body["buyer_portal_url"].startswith("/buyer-reply/")
    assert body["dispatched_at"] is not None
    assert {o["buyer_id"] for o in body["offers"]} == {a["buyer_id"] for a in allocations}

    run = get_run(app_client, run_id)
    assert steps(run)[-1] == ("dispatch_offers_gate_1", "ok")
    assert db_status(app_client, run_id) == "waiting_buyer"
    assert waiting(app_client, run_id) == ["wait_for_buyers"]
    assert rows(app_client, run_id) == (1, 8)
    # Spy berfungsi: satu pesan per pembeli, semuanya untuk run ini, dengan tautan portal yang sama.
    assert len(sent) == 8
    assert {sent_run_id for sent_run_id, _, _ in sent} == {run_id}
    assert {(buyer, path) for _, buyer, path in sent} == {(o["buyer_id"], o["portal_path"]) for o in body["offers"]}

    assert_conflict(gate_1(app_client, run_id), "waiting_buyer")
    assert rows(app_client, run_id) == (1, 8)
    assert len(sent) == 8
