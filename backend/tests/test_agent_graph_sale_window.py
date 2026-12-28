"""Validasi tanggal panen di graf agen (spec p1-day2-sale-window-review, Paket A).

Petak yang tanggal perkiraan panennya sudah lewat tidak boleh sampai ke dispatch_offers:
- Validasi_Pertama di predict_harvest_stats menahan draf sebelum alokasi pembeli (Requirement 2).
- Validasi_Kedua di approval_gate_1 menilai ulang tanggal saat persetujuan diproses (Requirement 3).

Tanggal dihitung relatif terhadap perkiraan panen dari app/quant (harvest_of, day_at), dan fakta
data seed yang dipakai ikut diperiksa dengan assert. Graf dirakit tanpa database, Gemini, OSRM,
atau Telegram (lihat tests/sale_window_helpers.py).
"""

import re
from copy import copy
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from functools import cache
from typing import Any
from uuid import uuid4

import pytest
from langgraph.checkpoint.memory import InMemorySaver
from tests.sale_window_helpers import (
    Clock,
    RecordingFlow,
    approve,
    build_graph,
    day_at,
    draft,
    forecast_of,
    harvest_of,
    pending,
    reject,
    steps,
)
from tests.seed_replica import PLOTS, FakeRepo, ndvi_series

from app.agent.graph import AgentNodes, _date, _decimal, _kg, build_agent_graph
from app.agent.planner import MIN_LEAD_DAYS, Planner
from app.agent.run_store import run_response
from app.clock import WIB
from app.quant import optimizer
from app.quant.ndvi_forecast import InsufficientNdviData, forecast_harvest


def test_case_a_past_harvest_is_held_at_draft():
    """Kasus A: BRB-WNS-05, draf dibuat 2 Jan 2027 saat perkiraan panen sudah lewat 3 hari.

    Requirement 2.2: hold di Validasi_Pertama mengakhiri run dengan Penahanan_Waktu tanpa
    match_buyers_and_route dan tanpa berhenti di Gate 1.
    """
    code = "BRB-WNS-05"
    assert harvest_of(code) == date(2026, 12, 30)  # Fakta data seed, bukan bagian perilaku yang diuji.
    today = day_at(code, -3)
    assert today == date(2027, 1, 2)

    flow = RecordingFlow()
    graph = build_graph(Clock(today), flow)
    snapshot, config = draft(graph, [code])
    values = snapshot.values

    # Satu assert gabungan dulu, supaya contoh balik di main memuat semua angka sekaligus.
    assert (values["status"], pending(graph, config), len(values.get("allocations") or []), len(flow.dispatched)) == (
        "rejected_uncertainty", [], 0, 0,
    )
    assert values["allocations"] == []
    assert values["route_geojson"] is None
    alert = values["uncertainty_alert"]
    assert alert["action_required"] == "field_verification"
    assert alert["ticket_code"] == "VER-20270102-005"
    assert steps(values)[-1] == ("predict_harvest_stats", "warning")
    assert flow.dispatched == []


def test_case_b_draft_approved_after_harvest_is_not_dispatched():
    """Kasus B: BRB-WNS-01, draf 10 Jan 2027 (1 hari sebelum panen), disetujui 17 Jan 2027 (lewat 6 hari).

    Requirement 3.2: hold di Validasi_Kedua mengakhiri run dengan Penahanan_Waktu tanpa
    menjalankan dispatch_offers.
    """
    code = "BRB-WNS-01"
    assert harvest_of(code) == date(2027, 1, 11)  # Fakta data seed.
    draft_day, approve_day = day_at(code, 1), day_at(code, -6)
    assert (draft_day, approve_day) == (date(2027, 1, 10), date(2027, 1, 17))

    clock, flow = Clock(draft_day), RecordingFlow()
    graph = build_graph(clock, flow)
    snapshot, config = draft(graph, [code])
    # Sisa 1 hari hanya diberi peringatan (K2), jadi draf tetap sampai Gate 1.
    assert snapshot.values["status"] == "waiting_gate_1"
    assert len(snapshot.values["allocations"]) == 8
    assert pending(graph, config) == ["gate_1"]

    clock.set(approve_day)
    values = approve(graph, config).values

    assert (values["status"], len(flow.dispatched), pending(graph, config)) == ("rejected_uncertainty", 0, [])
    assert flow.dispatched == []
    assert values["allocations"] == []
    assert values["route_geojson"] is None
    alert = values["uncertainty_alert"]
    assert alert["action_required"] == "field_verification"
    assert alert["ticket_code"] == "VER-20270117-001"
    assert steps(values)[-1] == ("dispatch_offers_gate_1", "warning")


# Domain Property 3. Sisa hari dihitung dari perkiraan panen tiap petak, jadi tanggal kalendernya
# berbeda per petak. Jeda persetujuan menggeser hari ini saat Gate 1 disetujui.
DRAFT_DAYS_TO_HARVEST = (-4, -1, 0, 1, 2, 3, 6)
APPROVAL_DELAYS = (0, 1, 4)


@dataclass(frozen=True)
class DispatchCase:
    """Satu kombinasi petak × sisa hari saat draf × jeda persetujuan, beserta hasil graf.

    approved False berarti draf tidak berhenti di Gate 1, jadi persetujuan tidak dijalankan.
    delay, today_approve, dan d_approve tetap dicatat sebagai rencana. final_values dan
    final_pending berisi state sesudah persetujuan, atau state draf bila tidak ada persetujuan.
    """

    code: str
    reliable: bool
    harvest_date: date
    d_draft: int
    delay: int
    d_approve: int
    today_draft: date
    today_approve: date
    draft_status: str
    draft_pending: tuple[str, ...]
    draft_forecast: dict[str, Any] | None
    approved: bool
    final_values: dict[str, Any]
    final_pending: tuple[str, ...]
    dispatch_calls: tuple[dict[str, Any], ...]


def expected_dispatch(case: DispatchCase) -> bool:
    """Model acuan Property 3: kirim hanya bila forecast andal dan panen belum lewat di kedua titik."""
    return case.reliable and case.d_draft >= 0 and case.d_approve >= 0


@cache
def _flow_template() -> RecordingFlow:
    return RecordingFlow()


def _fresh_flow() -> RecordingFlow:
    """RecordingFlow baru dengan catatan kosong.

    Konstruktor RecordingFlow membuat TelegramNotifier, yang membuat klien httpx beserta konteks
    SSL (sekitar 0,45 detik per instance). Untuk 252 kombinasi biaya itu jauh lebih besar daripada
    graf itu sendiri, jadi instance baru disalin dari satu templat. Notifier di dalamnya tidak pernah
    dipanggil, karena RecordingFlow mengganti dispatch_offers dan await_buyer_replies.
    """
    flow = copy(_flow_template())
    flow.replies, flow.dispatched, flow.awaited = [], [], []
    return flow


@cache
def dispatch_matrix() -> tuple[DispatchCase, ...]:
    """Jalankan graf untuk 12 petak seed × DRAFT_DAYS_TO_HARVEST × APPROVAL_DELAYS (252 kombinasi).

    Setiap kombinasi memakai graf, jam, checkpointer, dan RecordingFlow baru, lalu menyetujui Gate 1
    tanpa edit bila draf menunggu di sana. Hasilnya deterministik karena jam tetap dan dependensinya
    tiruan, jadi aman di-cache dan dipakai ulang oleh property lain. Jangan ubah isi record.
    """
    cases = []
    for code in PLOTS:
        reliable = forecast_of(code).is_reliable
        harvest = harvest_of(code)
        for d_draft in DRAFT_DAYS_TO_HARVEST:
            for delay in APPROVAL_DELAYS:
                today_draft = day_at(code, d_draft)
                today_approve = today_draft + timedelta(days=delay)
                clock, flow = Clock(today_draft), _fresh_flow()
                graph = build_graph(clock, flow)
                snapshot, config = draft(graph, [code])
                draft_values, draft_pending = snapshot.values, tuple(pending(graph, config))
                approved = "gate_1" in draft_pending
                if approved:
                    clock.set(today_approve)
                    final_values, final_pending = approve(graph, config).values, tuple(pending(graph, config))
                else:
                    final_values, final_pending = draft_values, draft_pending
                cases.append(DispatchCase(
                    code=code,
                    reliable=reliable,
                    harvest_date=harvest,
                    d_draft=d_draft,
                    delay=delay,
                    d_approve=(harvest - today_approve).days,
                    today_draft=today_draft,
                    today_approve=today_approve,
                    draft_status=draft_values.get("status"),
                    draft_pending=draft_pending,
                    draft_forecast=draft_values.get("forecast"),
                    approved=approved,
                    final_values=final_values,
                    final_pending=final_pending,
                    dispatch_calls=tuple(flow.dispatched),
                ))
    assert len(PLOTS) == 12
    assert len(cases) == len(PLOTS) * len(DRAFT_DAYS_TO_HARVEST) * len(APPROVAL_DELAYS) == 252
    assert all(c.d_approve == c.d_draft - c.delay for c in cases)
    return tuple(cases)


def test_property_3_dispatch_only_when_sale_timing_is_valid_at_both_checks():
    # Property 3: Dispatch hanya bila waktu jual layak di kedua titik
    # Validates: Requirements 2.1, 2.2, 3.1, 3.2, 3.7
    cases = dispatch_matrix()
    # Domain harus mencakup petak andal dan tidak andal, supaya kedua cabang ikut diuji.
    assert {c.reliable for c in cases} == {True, False}

    problems = []
    for c in cases:
        status, calls = c.final_values.get("status"), len(c.dispatch_calls)
        label = (
            f"{c.code} d_draft={c.d_draft} delay={c.delay} d_approve={c.d_approve}: "
            f"status={status} dispatch={calls}"
        )
        if expected_dispatch(c):
            if calls != 1:
                problems.append(f"{label} (harus dikirim tepat 1 kali)")
            elif c.dispatch_calls[0]["forecast"] != c.draft_forecast:
                problems.append(f"{label} (forecast yang dikirim berbeda dari forecast draf)")
        elif calls != 0 or status != "rejected_uncertainty" or c.final_pending:
            problems.append(f"{label} pending={list(c.final_pending)} (harus ditahan)")

    # Jumlahnya disimpan dulu supaya pytest -vv tidak mencetak seluruh daftar, hanya 15 contoh di pesan.
    count, shown = len(problems), "\n".join(problems[:15])
    assert count == 0, f"{count} dari {len(cases)} kombinasi melanggar Property 3. Contoh:\n{shown}"


# Sumber jam (tugas 4.3). Requirements 7.1, 7.2


def test_graph_without_clock_reads_patched_now_wib_on_every_call(monkeypatch):
    """Graf tanpa argumen clock membaca app.agent.graph.now_wib setiap kali jam dibutuhkan.

    Graf dirakit sebelum now_wib diganti, dan jam dimajukan di antara draf dan Gate 1. Bila now_wib
    diikat saat modul dimuat atau saat graf dirakit, timestamp di bawah akan memakai jam sistem.
    """
    # Requirements 7.1, 7.2
    graph = build_agent_graph(
        repo=FakeRepo(),
        buyer_flow=RecordingFlow(),
        planner=Planner(None),
        osrm=None,
        checkpointer=InMemorySaver(),
    )
    clock = Clock(date(2026, 12, 28))
    monkeypatch.setattr("app.agent.graph.now_wib", clock)

    snapshot, config = draft(graph, ["BRB-WNS-01"])
    values = snapshot.values
    assert values["status"] == "waiting_gate_1"
    draft_stamp = datetime(2026, 12, 28, 9, 0, tzinfo=WIB).isoformat()
    assert [log["timestamp"] for log in values["trace_logs"]] == [draft_stamp] * 3

    clock.set(date(2026, 12, 29), 10, 30)
    values = reject(graph, config).values
    assert values["status"] == "cancelled"
    assert steps(values)[-1] == ("dispatch_offers_gate_1", "warning")
    assert values["trace_logs"][-1]["timestamp"] == "2026-12-29T10:30:00+07:00"
    # Entri draf tidak ditulis ulang oleh jam yang baru.
    assert [log["timestamp"] for log in values["trace_logs"][:-1]] == [draft_stamp] * 3


def test_ticket_and_trace_come_from_the_same_agent_clock():
    """Tanggal ticket_code dan timestamp trace berasal dari Jam_Agen yang sama.

    Di sini dipakai Guardrail_Statistik (BRB-BLK-11), yang sudah ada di main. Teks alasan penahanan
    waktu baru ditambahkan di tugas 5, jadi tanggal di teks alasan diperiksa di Property 8 (tugas 6.4).
    """
    # Requirements 7.1, 7.2
    now = datetime(2027, 1, 2, 9, 0, tzinfo=WIB)
    graph = build_graph(Clock(now))
    snapshot, _ = draft(graph, ["BRB-BLK-11"])
    values = snapshot.values

    assert values["status"] == "rejected_uncertainty"
    ticket = values["uncertainty_alert"]["ticket_code"]
    assert ticket == "VER-20270102-011"
    stamps = [log["timestamp"] for log in values["trace_logs"]]
    assert stamps and set(stamps) == {now.isoformat()}
    assert ticket.split("-")[1] == datetime.fromisoformat(stamps[-1]).strftime("%Y%m%d")


def test_agent_today_is_wib_date_of_the_clock():
    """AgentNodes._today() mengubah waktu Jam_Agen ke WIB sebelum mengambil tanggalnya."""
    # Requirements 7.1, 7.2
    def today_at(moment: datetime) -> date:
        nodes = AgentNodes(FakeRepo(), Planner(None), None, optimizer.LogisticsParams(), Clock(moment))
        return nodes._today()

    # 17.30 UTC tanggal 1 Januari sama dengan 00.30 WIB tanggal 2 Januari.
    assert today_at(datetime(2027, 1, 1, 17, 30, tzinfo=timezone.utc)) == date(2027, 1, 2)
    assert today_at(datetime(2027, 1, 2, 23, 59, tzinfo=WIB)) == date(2027, 1, 2)


# Validasi_Pertama (tugas 5.4). Requirements 2.3, 2.4, 2.6, 4.6

# Kunci respons run, disalin dari test_agent_api.py (docs/api-contract.md bagian 3).
RUN_KEYS = {
    "run_id", "thread_id", "status", "goal", "trace_logs", "forecast", "allocations",
    "route_geojson", "uncertainty_alert", "buyer_replies", "final_order",
}
# Fakta data seed yang dipakai di bawah: (tanggal perkiraan panen, harvest_window_days).
SEED_HARVEST = {
    "BRB-WNS-05": (date(2026, 12, 30), 1.0),
    "BRB-WNS-01": (date(2027, 1, 11), 1.5),
}
# Kalimat tambahan template design.md bila rentang perkiraan sudah mencakup hari ini.
RANGE_NOTE = " Rentang perkiraan sudah mencakup hari ini."


def main_ok_summary(code: str) -> str:
    """Teks ok predict_harvest_stats di main 7a34449 untuk forecast andal, disalin dari graph.py main."""
    plot = PLOTS[code]
    result = forecast_harvest(ndvi_series(code), plot["area_ha"], plot["commodity"])
    return (
        f"Estimasi panen {_date(result.harvest_date)} (±{_decimal(result.harvest_window_days)} hari, CI 95%), "
        f"volume {_kg(result.volume_kg)} kg (CI {_kg(result.volume_ci_low_kg)}-{_kg(result.volume_ci_high_kg)} kg). "
        f"Lolos ambang ketidakpastian ±{result.threshold_days:g} hari."
    )


def assert_seed_harvest(code: str) -> None:
    """Fakta data seed, bukan bagian perilaku yang diuji."""
    assert (harvest_of(code), forecast_of(code).harvest_window_days) == SEED_HARVEST[code]


def draft_at(day: date, plot_codes: list[str], repo: Any = None) -> tuple[dict[str, Any], list[str]]:
    """Draf dengan jam tetap 09.00 WIB. Mengembalikan (state, interrupt yang menunggu)."""
    graph = build_graph(Clock(day), _fresh_flow(), repo=repo)
    snapshot, config = draft(graph, plot_codes)
    return snapshot.values, pending(graph, config)


def predict_entry(values: dict[str, Any]) -> dict[str, Any]:
    """Satu-satunya entri predict_harvest_stats di trace draf."""
    entries = [log for log in values["trace_logs"] if log["step"] == "predict_harvest_stats"]
    assert len(entries) == 1
    return entries[0]


@pytest.mark.parametrize(
    ("days", "today", "includes_today", "note"),
    [
        (0, date(2026, 12, 30), True, " Perkiraan panen jatuh hari ini, kurang dari 3 hari waktu balas pembeli."),
        (1, date(2026, 12, 29), True, " Panen 1 hari lagi, kurang dari 3 hari waktu balas pembeli."),
        # Lebar ±1,0 hari: rentangnya 29-31 Des, jadi belum mencakup 28 Des.
        (2, date(2026, 12, 28), False, " Panen 2 hari lagi, kurang dari 3 hari waktu balas pembeli."),
    ],
    ids=["hari-panen", "1-hari-lagi", "2-hari-lagi"],
)
def test_first_check_warns_within_buyer_lead_time_and_continues(days, today, includes_today, note):
    """BRB-WNS-05 dengan sisa 0-2 hari: warn, entri predict_harvest_stats warning, lalu tetap ke Gate 1."""
    # Requirements 2.3, 2.6
    code = "BRB-WNS-05"
    assert_seed_harvest(code)
    assert day_at(code, days) == today

    values, waiting = draft_at(today, [code])

    assert (values["status"], waiting) == ("waiting_gate_1", ["gate_1"])
    assert len(values["allocations"]) > 0
    assert steps(values) == [
        ("fetch_ndvi_timeseries", "ok"), ("predict_harvest_stats", "warning"), ("match_buyers_and_route", "ok"),
    ]
    expected = main_ok_summary(code) + note + (RANGE_NOTE if includes_today else "")
    assert predict_entry(values)["summary"] == expected
    window = values["sale_window"]
    assert (window["action"], window["checked_at"], window["days_to_harvest"]) == ("warn", "draft", days)
    assert (window["today"], window["lead_days"]) == (today.isoformat(), 3)
    assert window["window_includes_today"] is includes_today


@pytest.mark.parametrize(
    ("code", "days", "today"),
    [
        ("BRB-WNS-05", 3, date(2026, 12, 27)),
        ("BRB-WNS-05", 6, date(2026, 12, 24)),
        ("BRB-WNS-01", 3, date(2027, 1, 8)),
    ],
    ids=["wns05-tepat-3-hari", "wns05-6-hari", "wns01-tepat-3-hari"],
)
def test_first_check_proceeds_with_main_text_from_three_days(code, days, today):
    """Sisa tepat 3 hari atau lebih: proceed, status ok, dan teks sama persis dengan main."""
    # Requirements 2.4, 2.6
    assert_seed_harvest(code)
    assert day_at(code, days) == today

    values, waiting = draft_at(today, [code])

    assert (values["status"], waiting) == ("waiting_gate_1", ["gate_1"])
    assert len(values["allocations"]) > 0
    entry = predict_entry(values)
    assert (entry["status"], entry["summary"]) == ("ok", main_ok_summary(code))
    window = values["sale_window"]
    assert (window["action"], window["checked_at"], window["days_to_harvest"]) == ("proceed", "draft", days)


def test_first_check_notes_when_estimate_range_already_covers_today():
    """Petak andal dengan lebar ±1 hari atau lebih, 1 hari sebelum panen: rentangnya sudah mencakup hari ini."""
    # Requirements 2.3
    code = next(c for c in PLOTS if forecast_of(c).is_reliable and forecast_of(c).harvest_window_days >= 1)
    width = forecast_of(code).harvest_window_days
    assert 1 - width <= 0 <= 1 + width

    values, waiting = draft_at(day_at(code, 1), [code])

    assert (values["status"], waiting) == ("waiting_gate_1", ["gate_1"])
    window = values["sale_window"]
    assert (window["action"], window["days_to_harvest"], window["window_includes_today"]) == ("warn", 1, True)
    entry = predict_entry(values)
    assert entry["status"] == "warning"
    assert entry["summary"] == (
        main_ok_summary(code) + " Panen 1 hari lagi, kurang dari 3 hari waktu balas pembeli." + RANGE_NOTE
    )


def test_auto_pick_is_held_when_every_reliable_plot_is_past_harvest():
    """26 Jan 2027: semua petak andal sudah lewat panen, jadi pilihan otomatis pun ditahan sebelum alokasi."""
    # Requirements 2.2, 4.6
    today = date(2027, 1, 26)
    reliable = [c for c in PLOTS if forecast_of(c).is_reliable]
    assert reliable and all(harvest_of(c) < today for c in reliable)  # Fakta data seed.

    values, waiting = draft_at(today, [])

    assert (values["status"], waiting) == ("rejected_uncertainty", [])
    assert values["allocations"] == []
    assert values["route_geojson"] is None
    assert values["forecast"]["plot_code"] in reliable
    assert values["forecast"]["is_reliable"] is True
    assert values["sale_window"]["action"] == "hold"
    assert steps(values)[-1] == ("predict_harvest_stats", "warning")
    alert = values["uncertainty_alert"]
    assert "sudah lewat" in alert["reason"]
    assert "Belum diketahui apakah" in alert["reason"]
    assert alert["ticket_code"].startswith("VER-20270126-")


class ThreeObservationRepo(FakeRepo):
    """FakeRepo yang hanya memberi 3 observasi NDVI terakhir, di bawah minimum forecast_harvest."""

    def ndvi_observations(self, code: str):
        return super().ndvi_observations(code)[-3:]


def forecast_null_draft() -> tuple[dict[str, Any], list[str]]:
    """Draf BRB-WNS-01 pada 1 Feb 2027 dengan 3 observasi saja, sehingga forecast null.

    Menurut deret lengkap, tanggal perkiraan panen petak itu sudah lewat pada hari tersebut.
    """
    code, today = "BRB-WNS-01", date(2027, 2, 1)
    plot = PLOTS[code]
    with pytest.raises(InsufficientNdviData):
        forecast_harvest(ndvi_series(code)[-3:], plot["area_ha"], plot["commodity"])
    assert harvest_of(code) < today
    return draft_at(today, [code], repo=ThreeObservationRepo())


def test_missing_forecast_keeps_statistical_guardrail_without_sale_window():
    """Forecast null tetap ditangani Guardrail_Statistik, dan Validasi_Pertama tidak dijalankan."""
    # Requirements 2.5, 2.6
    values, waiting = forecast_null_draft()

    assert (values["status"], waiting) == ("rejected_uncertainty", [])
    assert values["forecast"] is None
    assert values["uncertainty_alert"]["reason"].startswith("Observasi NDVI petak BRB-WNS-01 belum cukup")
    assert values.get("sale_window") is None
    assert steps(values)[-1] == ("predict_harvest_stats", "warning")


def test_hold_reasons_differ_by_cause():
    """Forecast null, interval lebar, dan tanggal lewat memberi alasan yang berbeda dengan tindakan yang sama."""
    # Requirements 2.5, 4.5, 4.6
    assert forecast_of("BRB-BLK-11").is_reliable is False  # Fakta data seed.
    assert day_at("BRB-WNS-05", -3) == date(2027, 1, 2)
    alerts = {
        "forecast_null": forecast_null_draft()[0]["uncertainty_alert"],
        "statistik": draft_at(date(2026, 12, 28), ["BRB-BLK-11"])[0]["uncertainty_alert"],
        "waktu": draft_at(date(2027, 1, 2), ["BRB-WNS-05"])[0]["uncertainty_alert"],
    }
    reasons = {cause: alert["reason"] for cause, alert in alerts.items()}

    assert len(set(reasons.values())) == 3
    assert [cause for cause, text in reasons.items() if "sudah lewat" in text] == ["waktu"]
    assert [cause for cause, text in reasons.items() if "Lebar interval" in text] == ["statistik"]
    assert [cause for cause, text in reasons.items() if "belum cukup" in text] == ["forecast_null"]
    assert {alert["action_required"] for alert in alerts.values()} == {"field_verification"}


@pytest.mark.parametrize(("days", "action"), [(1, "warn"), (-3, "hold")], ids=["warn-1-hari", "hold-kasus-a"])
def test_sale_window_stays_out_of_run_response(days, action):
    """sale_window ada di state graf, tetapi respons run hanya memuat RUN_KEYS."""
    # Requirements 2.6
    code = "BRB-WNS-05"
    values, _ = draft_at(day_at(code, days), [code])

    assert values["sale_window"]["action"] == action
    run = run_response(values)
    assert set(run) == RUN_KEYS
    assert "sale_window" not in run


def test_case_a_trace_says_offer_is_held():
    """Kasus A: entri predict_harvest_stats warning berisi teks main ditambah kalimat penahanan."""
    # Requirements 4.6
    code = "BRB-WNS-05"
    assert_seed_harvest(code)
    today = day_at(code, -3)
    assert today == date(2027, 1, 2)

    values, _ = draft_at(today, [code])

    entry = predict_entry(values)
    base = main_ok_summary(code)
    assert entry["status"] == "warning"
    assert entry["summary"].startswith(base)
    assert "sudah lewat 3 hari" in entry["summary"]
    assert "Penawaran ditahan." in entry["summary"]
    assert entry["summary"] == (
        f"{base} Perkiraan panen sudah lewat 3 hari dari hari ini (2 Januari 2027). Penawaran ditahan."
    )


# Restart sebelum Gate 1 (tugas 6.3). Requirements 3.5

RESTART_DRAFT_DAYS_TO_HARVEST = 5
RESTART_APPROVAL_DAYS_TO_HARVEST = (-3, -1, 0, 2, 4)
RESTART_DECISIONS = {"approve": approve, "reject": reject}


def _outcome(graph, config, flows: list[RecordingFlow]) -> dict[str, Any]:
    """Ringkasan run sesudah resume. Panggilan dispatch digabung dari semua flow satu jalur."""
    values = graph.get_state(config).values
    return {
        "status": values.get("status"),
        "dispatch_calls": [call for flow in flows for call in flow.dispatched],
        "uncertainty_alert": values.get("uncertainty_alert"),
        "trace": [(e["step"], e["status"], e["summary"], e["timestamp"]) for e in values.get("trace_logs") or []],
        "sale_window": values.get("sale_window"),
        "allocations": values.get("allocations"),
        "route_geojson": values.get("route_geojson"),
        "gate_1_decision": values.get("gate_1_decision"),
        "pending": pending(graph, config),
    }


def _resume_both_ways(code: str, d_approve: int, decision: str) -> dict[str, Any]:
    """Satu kasus Property 5: resume tanpa restart (jalur A) dan sesudah restart (jalur B).

    Kedua jalur membuat draf dengan run_id yang sama saat d = 5, lalu memproses keputusan Gate 1
    pada day_at(code, d_approve). Semua jam pukul 09.00 WIB.
    - Jalur A: satu instance graf, satu InMemorySaver, satu Clock, dan satu RecordingFlow dari draf
      sampai resume.
    - Jalur B: instance B1 membuat draf di atas InMemorySaver lain. Instance B2 dirakit baru dengan
      build_graph di atas checkpointer yang sama, dengan Clock dan RecordingFlow baru, seperti server
      yang restart saat run menunggu Gate 1. B1 tidak dipakai lagi sesudah draf.
    Resume hanya dijalankan bila draf menunggu di Gate 1. Bila tidak, ringkasan memuat state draf.
    """
    run_id = str(uuid4())
    draft_day, approve_day = day_at(code, RESTART_DRAFT_DAYS_TO_HARVEST), day_at(code, d_approve)
    resume = RESTART_DECISIONS[decision]

    clock_a, flow_a = Clock(draft_day), _fresh_flow()
    graph_a = build_graph(clock_a, flow_a, checkpointer=InMemorySaver())
    _, config_a = draft(graph_a, [code], run_id=run_id)
    draft_pending_a = pending(graph_a, config_a)
    if draft_pending_a == ["gate_1"]:
        clock_a.set(approve_day)
        resume(graph_a, config_a)

    saver_b = InMemorySaver()
    flow_b1 = _fresh_flow()
    graph_b1 = build_graph(Clock(draft_day), flow_b1, checkpointer=saver_b)
    _, config_b = draft(graph_b1, [code], run_id=run_id)
    draft_pending_b = pending(graph_b1, config_b)
    flow_b2 = _fresh_flow()
    graph_b2 = build_graph(Clock(approve_day), flow_b2, checkpointer=saver_b)
    # Instance baru harus melihat interrupt yang sama dari checkpoint sebelum restart.
    restored_pending_b = pending(graph_b2, config_b)
    if restored_pending_b == ["gate_1"]:
        resume(graph_b2, config_b)

    return {
        "approve_day": approve_day,
        "draft_pending": (draft_pending_a, draft_pending_b, restored_pending_b),
        "same_instance": _outcome(graph_a, config_a, [flow_a]),
        "restarted": _outcome(graph_b2, config_b, [flow_b1, flow_b2]),
        "dispatch_by_b1": len(flow_b1.dispatched),
        "dispatch_by_b2": len(flow_b2.dispatched),
    }


def _restart_expectation_problems(code: str, d_approve: int, decision: str, run: dict[str, Any]) -> list[str]:
    """Hasil jalur restart dibandingkan dengan keputusan yang diharapkan (Requirements 3.2-3.5)."""
    got = run["restarted"]
    calls, approve_day = len(got["dispatch_calls"]), run["approve_day"].isoformat()
    window = got["sale_window"] or {}
    last = got["trace"][-1][:2] if got["trace"] else None
    problems = []
    if decision == "reject":
        if (got["status"], calls, got["pending"], last) != ("cancelled", 0, [], ("dispatch_offers_gate_1", "warning")):
            problems.append(f"reject harus cancelled tanpa dispatch, dapat {got['status']} dispatch={calls}")
        # Penolakan tidak menjalankan Validasi_Kedua, jadi penilaian terakhir tetap milik draf.
        if (window.get("checked_at"), window.get("days_to_harvest")) != ("draft", RESTART_DRAFT_DAYS_TO_HARVEST):
            problems.append(f"sale_window sesudah reject harus milik draf, dapat {window}")
        return problems

    # Validasi_Kedua di instance baru memakai Hari_Ini_WIB saat persetujuan diproses (Requirement 3.5).
    if (window.get("checked_at"), window.get("today"), window.get("days_to_harvest")) != ("gate_1", approve_day, d_approve):
        problems.append(f"Validasi_Kedua tidak memakai jam saat persetujuan, sale_window={window}")
    if d_approve < 0:
        alert = got["uncertainty_alert"] or {}
        if (got["status"], calls, got["pending"], window.get("action")) != ("rejected_uncertainty", 0, [], "hold"):
            problems.append(f"approve d<0 harus ditahan tanpa dispatch, dapat {got['status']} dispatch={calls}")
        if alert.get("ticket_code") != f"VER-{run['approve_day']:%Y%m%d}-{int(code[-2:]):03d}":
            problems.append(f"tiket harus bertanggal hari persetujuan, dapat {alert.get('ticket_code')}")
    else:
        action = "warn" if d_approve < MIN_LEAD_DAYS else "proceed"
        if (calls, got["status"], got["pending"], window.get("action")) != (1, "waiting_gate_2", ["gate_2"], action):
            problems.append(f"approve d>=0 harus dikirim tepat 1 kali, dapat {got['status']} dispatch={calls}")
        # Penawaran sesudah restart harus dikirim oleh instance baru, bukan instance pembuat draf.
        if (run["dispatch_by_b1"], run["dispatch_by_b2"]) != (0, 1):
            problems.append(f"dispatch B1={run['dispatch_by_b1']} B2={run['dispatch_by_b2']}, harus 0 dan 1")
    return problems


def test_property_5_restart_does_not_skip_second_check():
    # Property 5: Restart tidak melewati validasi
    # Validates: Requirements 3.5
    reliable = [code for code in PLOTS if forecast_of(code).is_reliable]
    cases = [
        (code, d, decision)
        for code in reliable
        for d in RESTART_APPROVAL_DAYS_TO_HARVEST
        for decision in RESTART_DECISIONS
    ]
    assert len(reliable) == 10
    assert len(cases) == 100

    problems = []
    for code, d, decision in cases:
        label = f"{code} d_approve={d} {decision}"
        run = _resume_both_ways(code, d, decision)
        if run["draft_pending"] != (["gate_1"], ["gate_1"], ["gate_1"]):
            problems.append(f"{label}: draf d=5 tidak menunggu Gate 1 di semua instance {run['draft_pending']}")
            continue
        same, restarted = run["same_instance"], run["restarted"]
        diff = sorted(key for key in same if same[key] != restarted[key])
        if diff:
            shown = {key: (same[key], restarted[key]) for key in diff if key != "trace"}
            problems.append(f"{label}: jalur restart berbeda di {diff}: {shown}")
        problems += [f"{label}: {problem}" for problem in _restart_expectation_problems(code, d, decision, run)]

    count, shown = len(problems), "\n".join(problems[:15])
    assert count == 0, f"{count} masalah dari {len(cases)} kasus Property 5. Contoh:\n{shown}"


# Isi penahanan dan kontrak (tugas 6.4). Requirements 4.2, 4.3, 4.4, 4.5, 4.8, 5.1

# Disalin dari test_agent_api.py (docs/api-contract.md, nama step trace_logs).
CONTRACT_STEPS = {
    "fetch_ndvi_timeseries",
    "predict_harvest_stats",
    "match_buyers_and_route",
    "dispatch_offers_gate_1",
    "process_buyer_replies",
    "confirm_order_gate_2",
}
# Tujuh status run di docs/api-contract.md bagian status.
CONTRACT_STATUSES = {
    "running", "waiting_gate_1", "rejected_uncertainty", "waiting_buyer", "waiting_gate_2", "completed", "cancelled",
}
TICKET_PATTERN = re.compile(r"^VER-\d{8}-\d{3}$")
# Satu-satunya kalimat yang boleh menyebut dipanen atau terjual: kalimat ketidaktahuan (Requirement 4.3).
UNKNOWN_HARVEST = "Belum diketahui apakah bawangnya sudah dipanen, masih di lahan, atau sudah terjual"
# Penyebab milik Guardrail_Statistik (Requirement 4.5) dan pernyataan pasti (Requirement 4.3).
STATISTICAL_CAUSES = ("interval", "derau", "±")
DEFINITE_CLAIMS = ("sudah dipanen dan", "sudah dipanen.", "sudah terjual.")


def hold_checklist(code: str) -> list[str]:
    """Checklist Penahanan_Waktu dari template design.md."""
    return [
        f"Pastikan bawang di Petak {code} masih di lahan dan belum terjual",
        "Bila masih di lahan, cek fisik leher batang (rebah >60%) dan ukur sampel berat umbi pada 3 titik acak",
        "Catat tanggal panen sebenarnya untuk memperbaiki data petak",
    ]


def draft_hold_reason(code: str, harvest: date, today: date, late: int) -> str:
    """reason Penahanan_Waktu di Validasi_Pertama, dari template design.md."""
    return (
        f"Perkiraan panen petak {code} jatuh pada {_date(harvest)}, sudah lewat {late} hari dari hari ini "
        f"({_date(today)}). {UNKNOWN_HARVEST}, jadi penawaran ditahan sampai dicek."
    )


def gate_1_hold_reason(code: str, harvest: date, today: date, late: int) -> str:
    """reason Penahanan_Waktu di Validasi_Kedua, dari template design.md."""
    return (
        f"Gate 1 disetujui pada {_date(today)}, tetapi perkiraan panen petak {code} ({_date(harvest)}) "
        f"sudah lewat {late} hari. {UNKNOWN_HARVEST}, jadi penawaran tidak dikirim."
    )


def ticket_for(code: str, today: date) -> str:
    return f"VER-{today:%Y%m%d}-{int(code[-2:]):03d}"


def _timing_hold_problems(case: DispatchCase) -> list[str]:
    """Pelanggaran Property 8 untuk satu run yang ditahan karena waktu.

    Penahanan di draf (d_draft < 0) memakai hari ini saat draf dibuat. Penahanan di Gate 1
    (d_draft >= 0, d_approve < 0) memakai hari ini saat persetujuan diproses.
    """
    at_draft = case.d_draft < 0
    today = case.today_draft if at_draft else case.today_approve
    late = -(case.d_draft if at_draft else case.d_approve)
    code, harvest, values = case.code, case.harvest_date, case.final_values
    alert = values.get("uncertainty_alert") or {}
    reason, checklist = alert.get("reason") or "", alert.get("checklist") or []
    ticket = ticket_for(code, today)
    problems = []

    for part in (code, _date(harvest), _date(today), f"sudah lewat {late} hari", "Belum diketahui apakah"):
        if part not in reason:
            problems.append(f"reason tidak memuat {part!r}")
    problems += [f"reason menyebut {word!r}" for word in STATISTICAL_CAUSES if word in reason]
    problems += [
        f"pernyataan pasti {claim!r}" for claim in DEFINITE_CLAIMS if any(claim in text for text in (reason, *checklist))
    ]
    rest = reason.replace(UNKNOWN_HARVEST, "")
    problems += [f"{word!r} di luar kalimat ketidaktahuan" for word in ("dipanen", "terjual") if word in rest]
    expected = (draft_hold_reason if at_draft else gate_1_hold_reason)(code, harvest, today, late)
    if reason != expected:
        problems.append(f"reason berbeda dari template: {reason!r}")

    ticket_code = alert.get("ticket_code") or ""
    if not TICKET_PATTERN.match(ticket_code) or ticket_code != ticket:
        problems.append(f"ticket_code {ticket_code!r}, harus {ticket!r}")
    if alert.get("action_required") != "field_verification":
        problems.append(f"action_required {alert.get('action_required')!r}")
    if checklist != hold_checklist(code):
        problems.append(f"checklist berbeda dari template: {checklist}")
    if values.get("allocations") != [] or values.get("route_geojson") is not None:
        problems.append("allocations harus kosong dan route_geojson null")

    last = (values.get("trace_logs") or [{}])[-1]
    entry = (last.get("step"), last.get("status"))
    summary = last.get("summary") or ""
    if at_draft:
        note = f"Perkiraan panen sudah lewat {late} hari dari hari ini ({_date(today)}). Penawaran ditahan."
        if entry != ("predict_harvest_stats", "warning") or not summary.endswith(note):
            problems.append(f"entri trace terakhir {entry}: {summary!r}")
    else:
        note = f"Gate 1 disetujui, tetapi perkiraan panen sudah lewat {late} hari. Penawaran tidak dikirim. Tiket {ticket}."
        if (*entry, summary) != ("dispatch_offers_gate_1", "warning", note):
            problems.append(f"entri trace terakhir {entry}: {summary!r}")
    return problems


def test_property_8_timing_hold_content_matches_template_and_contract():
    # Property 8: Isi penahanan sesuai template dan kontrak
    # Validates: Requirements 4.2, 4.3, 4.4, 4.5, 4.8, 5.1
    cases = dispatch_matrix()
    # Penahanan karena waktu = petak andal yang menurut model acuan Property 3 tidak dikirim.
    holds = [c for c in cases if c.reliable and not expected_dispatch(c)]
    at_draft = [c for c in holds if c.d_draft < 0]
    at_gate_1 = [c for c in holds if c.d_draft >= 0 and c.d_approve < 0]
    assert len(holds) > 100
    assert len(at_draft) + len(at_gate_1) == len(holds)
    assert at_draft and at_gate_1

    problems = []
    for c in holds:
        stage = "draft" if c.d_draft < 0 else "gate_1"
        label = f"{c.code} {stage} d_draft={c.d_draft} delay={c.delay} d_approve={c.d_approve}"
        problems += [f"{label}: {problem}" for problem in _timing_hold_problems(c)]

    # Kontrak untuk semua 252 kombinasi, termasuk yang dikirim dan yang ditahan Guardrail_Statistik.
    for c in cases:
        label = f"{c.code} d_draft={c.d_draft} delay={c.delay}"
        unknown_steps = sorted({log["step"] for log in c.final_values.get("trace_logs") or []} - CONTRACT_STEPS)
        if unknown_steps:
            problems.append(f"{label}: step di luar kontrak {unknown_steps}")
        statuses = {c.draft_status, c.final_values.get("status")}
        if not statuses <= CONTRACT_STATUSES:
            problems.append(f"{label}: status di luar kontrak {sorted(statuses - CONTRACT_STATUSES, key=str)}")

    count, shown = len(problems), "\n".join(problems[:15])
    assert count == 0, (
        f"{count} masalah dari {len(holds)} penahanan ({len(at_draft)} draf, {len(at_gate_1)} Gate 1) "
        f"dan {len(cases)} kombinasi. Contoh:\n{shown}"
    )


# Validasi_Kedua, tes contoh (tugas 6.5). Requirements 3.6, 3.8, 4.7

WNS01 = "BRB-WNS-01"


def reopen_gate_1(graph, config, update: dict[str, Any]) -> None:
    """Ubah state draf yang menunggu Gate 1, lalu kembalikan interrupt gate_1.

    Di langgraph 1.3.6, update_state menulis checkpoint baru, dan interrupt yang menunggu di
    checkpoint lama tidak ikut pindah (dicek dengan probe sebelum tes ini ditulis). Karena itu graf
    dijalankan lagi dengan invoke(None). approval_gate_1 berjalan dari awal dan langsung berhenti di
    interrupt(), tanpa efek lain, jadi hasilnya sama dengan checkpoint yang menunggu Gate 1 dengan
    state yang sudah diubah.
    """
    graph.update_state(config, update)
    assert pending(graph, config) == []
    graph.invoke(None, config)
    assert pending(graph, config) == ["gate_1"]


@pytest.mark.parametrize(("d_approve", "held"), [(-2, True), (2, False)], ids=["lewat-2-hari", "2-hari-lagi"])
def test_old_checkpoint_without_sale_window_is_still_checked(d_approve, held):
    """Checkpoint dari sebelum Perubahan_P1 tidak memuat sale_window, ditiru dengan sale_window None.

    Validasi_Kedua hanya membaca forecast, jadi tanggal yang sudah lewat tetap ditahan, dan tanggal
    yang masih layak tetap dikirim seperti biasa.
    """
    # Requirements 3.6
    assert harvest_of(WNS01) == date(2027, 1, 11)  # Fakta data seed.
    clock, flow = Clock(day_at(WNS01, 3)), _fresh_flow()
    graph = build_graph(clock, flow)
    snapshot, config = draft(graph, [WNS01])
    assert snapshot.values["sale_window"]["action"] == "proceed"
    reopen_gate_1(graph, config, {"sale_window": None})
    assert graph.get_state(config).values.get("sale_window") is None

    approve_day = day_at(WNS01, d_approve)
    clock.set(approve_day)
    values = approve(graph, config).values

    window = values["sale_window"]
    assert (window["checked_at"], window["today"], window["days_to_harvest"]) == (
        "gate_1", approve_day.isoformat(), d_approve,
    )
    if held:
        assert (values["status"], len(flow.dispatched), pending(graph, config)) == ("rejected_uncertainty", 0, [])
        assert window["action"] == "hold"
        assert values["uncertainty_alert"]["reason"] == gate_1_hold_reason(
            WNS01, date(2027, 1, 11), approve_day, -d_approve,
        )
        assert values["uncertainty_alert"]["ticket_code"] == "VER-20270113-001"
        assert (values["allocations"], values["route_geojson"]) == ([], None)
    else:
        assert (values["status"], len(flow.dispatched), pending(graph, config)) == ("waiting_gate_2", 1, ["gate_2"])
        assert window["action"] == "warn"
        assert flow.dispatched[0]["allocations"] == snapshot.values["allocations"]
        assert flow.dispatched[0]["forecast"] == snapshot.values["forecast"]


# Cara merusak forecast di checkpoint. Ketiganya membuat Validasi_Kedua tidak bisa membaca tanggal panen.
BROKEN_FORECASTS = {
    "forecast-null": lambda forecast: None,
    "harvest-date-tidak-sah": lambda forecast: {**forecast, "harvest_date": "bukan-tanggal"},
    "harvest-date-hilang": lambda forecast: {k: v for k, v in forecast.items() if k != "harvest_date"},
}


@pytest.mark.parametrize("broken", list(BROKEN_FORECASTS))
def test_gate_1_holds_when_draft_has_no_usable_harvest_date(broken):
    """Forecast atau harvest_date hilang (atau tidak sah) saat Gate 1 disetujui: penawaran tidak dikirim.

    Arah aman adalah menahan. Tiket bertanggal hari persetujuan, dan sale_window dikosongkan karena
    tidak ada penilaian yang bisa disimpan.
    """
    # Requirements 3.8, 4.7
    today = day_at(WNS01, 3)
    clock, flow = Clock(today), _fresh_flow()
    graph = build_graph(clock, flow)
    snapshot, config = draft(graph, [WNS01])
    assert snapshot.values["status"] == "waiting_gate_1"
    reopen_gate_1(graph, config, {"forecast": BROKEN_FORECASTS[broken](snapshot.values["forecast"])})

    values = approve(graph, config).values

    ticket = ticket_for(WNS01, today)
    assert ticket == "VER-20270108-001"
    assert (values["status"], len(flow.dispatched), pending(graph, config)) == ("rejected_uncertainty", 0, [])
    alert = values["uncertainty_alert"]
    assert alert["reason"] == "Draf petak BRB-WNS-01 tidak memuat tanggal perkiraan panen, jadi penawaran tidak dikirim."
    assert alert["ticket_code"] == ticket
    assert alert["action_required"] == "field_verification"
    assert alert["checklist"] == hold_checklist(WNS01)
    assert (values["allocations"], values["route_geojson"], values["sale_window"]) == ([], None, None)
    assert values["gate_1_decision"] == {"decision": "approve"}
    last = values["trace_logs"][-1]
    assert (last["step"], last["status"], last["summary"]) == (
        "dispatch_offers_gate_1",
        "warning",
        f"Gate 1 disetujui, tetapi draf tidak memuat tanggal perkiraan panen. Penawaran tidak dikirim. Tiket {ticket}.",
    )


def test_case_b_hold_details_at_gate_1():
    """Kasus B rinci: draf 10 Jan 2027, disetujui 17 Jan 2027 saat perkiraan panen lewat 6 hari."""
    # Requirements 3.2, 4.7
    clock, flow = Clock(date(2027, 1, 10)), _fresh_flow()
    graph = build_graph(clock, flow)
    snapshot, config = draft(graph, [WNS01])
    draft_trace = snapshot.values["trace_logs"]

    clock.set(date(2027, 1, 17))
    values = approve(graph, config).values

    assert flow.dispatched == []
    # Entri draf tetap, dan persetujuan menambah tepat satu entri dispatch_offers_gate_1.
    assert values["trace_logs"][:-1] == draft_trace
    last = values["trace_logs"][-1]
    assert (last["step"], last["status"], last["summary"], last["timestamp"]) == (
        "dispatch_offers_gate_1",
        "warning",
        "Gate 1 disetujui, tetapi perkiraan panen sudah lewat 6 hari. Penawaran tidak dikirim. Tiket VER-20270117-001.",
        "2027-01-17T09:00:00+07:00",
    )
    assert values["gate_1_decision"] == {"decision": "approve"}
    assert values["allocations"] == []
    assert values["route_geojson"] is None
    window = values["sale_window"]
    assert (window["checked_at"], window["action"], window["today"], window["days_to_harvest"]) == (
        "gate_1", "hold", "2027-01-17", -6,
    )
    assert values["uncertainty_alert"]["reason"] == (
        "Gate 1 disetujui pada 17 Januari 2027, tetapi perkiraan panen petak BRB-WNS-01 (11 Januari 2027) "
        "sudah lewat 6 hari. Belum diketahui apakah bawangnya sudah dipanen, masih di lahan, atau sudah "
        "terjual, jadi penawaran tidak dikirim."
    )


def test_gate_1_edits_do_not_bypass_second_check():
    """Approve dengan edit pada d = -1 (draf pada d = 2): tetap ditahan, dan edit tidak diterapkan.

    Validasi_Kedua berjalan sebelum edit, jadi edit admin tidak bisa membawa run ke dispatch_offers.
    Keputusan beserta editnya tetap tersimpan di gate_1_decision.
    """
    # Requirements 3.2, 3.7
    clock, flow = Clock(day_at(WNS01, 2)), _fresh_flow()
    graph = build_graph(clock, flow)
    snapshot, config = draft(graph, [WNS01])
    first = snapshot.values["allocations"][0]
    edits = [{
        "buyer_id": first["buyer_id"],
        "allocated_kg": 100.0,
        "offer_price_per_kg": first["offer_price_per_kg"] + 1000,
    }]

    clock.set(day_at(WNS01, -1))
    values = approve(graph, config, edits=edits).values

    assert (values["status"], len(flow.dispatched), pending(graph, config)) == ("rejected_uncertainty", 0, [])
    assert (values["allocations"], values["route_geojson"]) == ([], None)
    assert values["gate_1_decision"] == {"decision": "approve", "edited_allocations": edits}
    assert values["sale_window"]["action"] == "hold"
    assert steps(values)[-1] == ("dispatch_offers_gate_1", "warning")
    assert "sudah lewat 1 hari" in values["uncertainty_alert"]["reason"]


def test_zeroed_allocations_after_harvest_date_are_held_not_cancelled():
    """Semua alokasi 0 kg pada d = -1 berakhir di Penahanan_Waktu, bukan cancelled.

    Ini perilaku yang dirancang (design.md, approval_gate_1): pemeriksaan tanggal didahulukan
    sebelum edit diterapkan. Di kedua hasil tidak ada penawaran yang dikirim. Bedanya, admin
    mendapat tiket verifikasi lapangan untuk tanggal yang sudah lewat. Sebagai pembanding, edit yang
    sama pada d = 0 tetap cancelled seperti main. Lewat API, route menolak edit seperti ini dengan
    NO_ALLOCATIONS, jadi kasus ini hanya bisa dicapai pemanggil graf langsung.
    """
    # Requirements 3.7
    outcomes = {}
    for d_approve in (-1, 0):
        clock, flow = Clock(day_at(WNS01, 2)), _fresh_flow()
        graph = build_graph(clock, flow)
        snapshot, config = draft(graph, [WNS01])
        edits = [
            {"buyer_id": a["buyer_id"], "allocated_kg": 0, "offer_price_per_kg": a["offer_price_per_kg"]}
            for a in snapshot.values["allocations"]
        ]
        clock.set(day_at(WNS01, d_approve))
        values = approve(graph, config, edits=edits).values
        last = values["trace_logs"][-1]
        outcomes[d_approve] = (
            values["status"], len(flow.dispatched), pending(graph, config), (last["step"], last["status"]),
        )
        if d_approve < 0:
            assert values["uncertainty_alert"]["ticket_code"] == ticket_for(WNS01, day_at(WNS01, d_approve))
            assert last["summary"].startswith("Gate 1 disetujui, tetapi perkiraan panen sudah lewat 1 hari.")
        else:
            assert values.get("uncertainty_alert") is None
            assert last["summary"] == "Semua alokasi dikosongkan di Gate 1. Tidak ada penawaran yang dikirim."

    assert outcomes == {
        -1: ("rejected_uncertainty", 0, [], ("dispatch_offers_gate_1", "warning")),
        0: ("cancelled", 0, [], ("dispatch_offers_gate_1", "warning")),
    }
