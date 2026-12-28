"""Tes pelestarian perilaku main (spec p1-day2-sale-window-review, Paket A).

Tes di berkas ini harus lulus di main sebelum validasi tanggal panen dipasang, dan tetap lulus
sesudahnya. Karena itu setiap tes hanya memakai tanggal yang menurut keputusan final tidak ditahan:
- d < 0 ditahan (K1), jadi draf dan persetujuan Gate 1 di sini dibuat pada d >= 0.
- 0 <= d < 3 hanya diberi peringatan (K2): status dan teks predict_harvest_stats berubah, tetapi
  angka dan alokasi tidak.
- d >= 3 sama persis dengan main.
- Petak tidak andal selalu ke Guardrail_Statistik, dan Gate 2 tidak memeriksa tanggal (K5).

d = Sisa_Hari_Panen = harvest_date menurut app/quant dikurangi Hari_Ini_WIB. Graf dirakit tanpa
database, Gemini, OSRM, atau Telegram (lihat tests/sale_window_helpers.py).
"""

import random
from datetime import date, timedelta
from functools import cache

from tests.sale_window_helpers import (
    Clock,
    RecordingFlow,
    approve,
    build_graph,
    confirm_gate_2,
    day_at,
    draft,
    forecast_of,
    pending,
    reject,
    steps,
)
from tests.seed_replica import BUYERS, PLOTS, FakeRepo, ndvi_series

# _date, _decimal, dan _kg hanya pemformat angka. Spec ini tidak mengubahnya.
from app.agent.graph import _date, _decimal, _kg, apply_gate_1_edits
from app.quant import optimizer
from app.quant.ndvi_forecast import forecast_harvest

# Petak andal menurut app/quant, bukan daftar kode yang ditulis tangan.
RELIABLE = [code for code in PLOTS if forecast_of(code).is_reliable]


class Bench:
    """Satu graf, satu jam, dan satu RecordingFlow yang dipakai ulang oleh semua kasus satu tes.

    RecordingFlow membuat TelegramNotifier, dan notifier itu memuat sertifikat SSL (sekitar 0,5 detik
    per objek). Membuatnya per kasus menghabiskan lebih dari 60 detik untuk 110 kasus. Produksi juga
    memakai satu graf untuk semua run. Setiap kasus memakai run_id baru dari draft(), dan catatan
    flow dikosongkan di awal kasus, jadi kasus tidak saling memengaruhi.
    """

    def __init__(self) -> None:
        self.clock = Clock(day_at(RELIABLE[0], 0))
        self.flow = RecordingFlow()
        self.graph = build_graph(self.clock, self.flow)

    def start(self, day, plot_codes: list[str]):
        """Kosongkan catatan flow, pasang jam, lalu buat draf. Mengembalikan (snapshot, config)."""
        self.flow.dispatched.clear()
        self.flow.awaited.clear()
        self.flow.replies = []
        self.clock.set(day)
        return draft(self.graph, plot_codes)


def _report(violations: list) -> str:
    return f"{len(violations)} pelanggaran, contoh: {violations[:3]}"


def _dates(first: date, last: date) -> list[date]:
    return [first + timedelta(days=i) for i in range((last - first).days + 1)]


# Keluaran Guardrail_Statistik di main 7a34449, diambil sekali dengan menjalankan graf main
# (build_graph + draft, 28 Des 2026 dan 20 Feb 2027 memberi teks yang sama) lalu ditempel di sini.
# Hanya tanggal ticket_code yang bergantung pada hari ini, jadi ticket_code diperiksa terpisah.
GUARDRAIL_MAIN = {
    "BRB-BLK-11": {
        "reason": (
            "Lebar interval prediksi (±6,3 hari) melebihi ambang aman (±3 hari) "
            "akibat derau awan pada NDVI simulasi (62% observasi berawan)."
        ),
        "checklist": [
            "Cek fisik leher batang (rebah >60%) di Petak BRB-BLK-11",
            "Ukur sampel berat umbi pada 3 titik acak",
            "Foto kanopi dari 4 sudut petak sebagai pengganti citra berawan",
        ],
        "action_required": "field_verification",
        "trace": [
            (
                "fetch_ndvi_timeseries",
                "ok",
                "Planner deterministik memilih petak BRB-BLK-11 (GEMINI_API_KEY kosong). "
                "Mengambil 16 observasi NDVI simulasi untuk petak BRB-BLK-11 (Luwungragi). "
                "Tutupan awan 62% observasi.",
            ),
            (
                "predict_harvest_stats",
                "warning",
                "Interval ketidakpastian ±6,3 hari, melebihi ambang ±3 hari. Penawaran diblokir.",
            ),
        ],
    },
    "BRB-BLK-12": {
        "reason": (
            "Lebar interval prediksi (±8,6 hari) melebihi ambang aman (±3 hari) "
            "akibat derau awan pada NDVI simulasi (62% observasi berawan)."
        ),
        "checklist": [
            "Cek fisik leher batang (rebah >60%) di Petak BRB-BLK-12",
            "Ukur sampel berat umbi pada 3 titik acak",
            "Foto kanopi dari 4 sudut petak sebagai pengganti citra berawan",
        ],
        "action_required": "field_verification",
        "trace": [
            (
                "fetch_ndvi_timeseries",
                "ok",
                "Planner deterministik memilih petak BRB-BLK-12 (GEMINI_API_KEY kosong). "
                "Mengambil 16 observasi NDVI simulasi untuk petak BRB-BLK-12 (Luwungragi). "
                "Tutupan awan 62% observasi.",
            ),
            (
                "predict_harvest_stats",
                "warning",
                "Interval ketidakpastian ±8,6 hari, melebihi ambang ±3 hari. Penawaran diblokir.",
            ),
        ],
    },
}
GUARDRAIL_STEPS = [("fetch_ndvi_timeseries", "ok"), ("predict_harvest_stats", "warning")]


@cache
def _main_numbers(code: str) -> dict:
    """Angka draf petak andal menurut app/quant, dirakit dengan cara yang sama dengan graph.py main.

    Tidak bergantung pada tanggal: forecast hanya membaca deret NDVI, dan optimizer hanya membaca
    lokasi, pembeli, volume, dan harga. Teks predict_harvest_stats adalah template main untuk
    forecast andal, disalin dari graph.py.
    """
    plot = PLOTS[code]
    result = forecast_harvest(ndvi_series(code), plot["area_ha"], plot["commodity"])
    price = FakeRepo().latest_market_price(plot["commodity"])
    origin = (plot["lon"], plot["lat"])
    plan = optimizer.plan_distribution(
        origin, BUYERS, result.volume_ci_low_kg, price["price_per_kg"], price["price_max_per_kg"], None,
        optimizer.LogisticsParams(),
    )
    chosen = {a["buyer_id"] for a in plan.allocations}
    return {
        "forecast": {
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
        },
        "allocations": plan.allocations,
        "route_geojson": plan.route_geojson,
        "logistics": {
            "origin": list(origin),
            "buyer_points": {b.buyer_id: [b.lon, b.lat] for b in BUYERS if b.buyer_id in chosen},
            "supply_kg": plan.supply_kg,
            "reference_price_per_kg": round(price["price_per_kg"]),
        },
        "predict_summary": (
            f"Estimasi panen {_date(result.harvest_date)} (±{_decimal(result.harvest_window_days)} hari, CI 95%), "
            f"volume {_kg(result.volume_kg)} kg (CI {_kg(result.volume_ci_low_kg)}-{_kg(result.volume_ci_high_kg)} kg). "
            f"Lolos ambang ketidakpastian ±{result.threshold_days:g} hari."
        ),
    }


def _random_edits(rng: random.Random, allocations: list[dict]) -> list[dict]:
    """Edit Gate 1 acak berbentuk EditedAllocation: sebagian pembeli, kg dalam [0, asli], harga 30.000-36.000.

    Sebagian edit dibuat 0 kg (pembeli dikeluarkan). Minimal satu pembeli tetap di atas 0 kg,
    seperti yang dijaga route (NO_ALLOCATIONS).
    """
    chosen = rng.sample(allocations, rng.randint(1, len(allocations)))
    edits = []
    for item in chosen:
        kg = 0.0 if rng.random() < 0.3 else round(rng.uniform(0, item["allocated_kg"]), rng.choice((0, 2)))
        edits.append({"buyer_id": item["buyer_id"], "allocated_kg": kg, "offer_price_per_kg": rng.randint(30_000, 36_000)})
    final = {a["buyer_id"]: a["allocated_kg"] for a in allocations} | {e["buyer_id"]: e["allocated_kg"] for e in edits}
    if not any(kg > 0 for kg in final.values()):
        edits[0]["allocated_kg"] = float(chosen[0]["allocated_kg"])
    return edits


# Property 4: Penolakan Gate 1 selalu membatalkan
# Validates: Requirements 3.4
def test_property_4_gate_1_reject_always_cancels():
    """Petak andal x d persetujuan -5..5, keputusan reject.

    Untuk d >= 0, draf dan penolakan dibuat pada tanggal yang sama. Untuk d < 0, draf dibuat
    pada d = 0 lalu ditolak pada tanggal d. Alasannya: sesudah perbaikan, draf dengan d < 0
    langsung ditahan di Validasi_Pertama dan tidak pernah sampai ke Gate 1. Dengan draf di d = 0
    (yang hanya diberi peringatan), penolakan tetap terjadi sesudah tanggal panen lewat, dan
    hasilnya harus tetap cancelled seperti di main.
    """
    cases = [(code, d) for code in RELIABLE for d in range(-5, 6)]
    assert len(cases) == 110

    bench, violations = Bench(), []
    graph, flow = bench.graph, bench.flow
    for code, d in cases:
        snapshot, config = bench.start(day_at(code, max(d, 0)), [code])
        if pending(graph, config) != ["gate_1"]:
            violations.append((code, d, "draf tidak sampai Gate 1", snapshot.values.get("status")))
            continue

        bench.clock.set(day_at(code, d))
        values = reject(graph, config).values
        observed = (
            values["status"],
            steps(values)[-1] if values.get("trace_logs") else None,
            len(flow.dispatched),
            pending(graph, config),
        )
        if observed != ("cancelled", ("dispatch_offers_gate_1", "warning"), 0, []):
            violations.append((code, d, observed))

    assert not violations, _report(violations)


# Property 6: Prioritas guardrail statistik
# Validates: Requirements 2.5
def test_property_6_statistical_guardrail_wins_on_every_date():
    """BRB-BLK-11 dan BRB-BLK-12 x setiap hari 28 Des 2026 sampai 20 Feb 2027.

    Rentang ini mencakup hari sebelum, pada, dan sesudah tanggal perkiraan panen kedua petak
    (10 dan 7 Jan 2027), jadi Validasi_Pertama tidak boleh mengubah keluaran guardrail statistik
    pada d positif, nol, maupun negatif.
    """
    days = _dates(date(2026, 12, 28), date(2027, 2, 20))
    cases = [(code, day) for code in GUARDRAIL_MAIN for day in days]
    assert (len(days), len(cases)) == (55, 110)

    bench, violations = Bench(), []
    for code, day in cases:
        snapshot, config = bench.start(day, [code])
        values, expected = snapshot.values, GUARDRAIL_MAIN[code]
        alert = values.get("uncertainty_alert") or {}
        observed = {
            "status": values.get("status"),
            "reason": alert.get("reason"),
            "checklist": alert.get("checklist"),
            "action_required": alert.get("action_required"),
            "ticket_code": alert.get("ticket_code"),
            "steps": steps(values),
            "trace": [(e["step"], e["status"], e["summary"]) for e in values.get("trace_logs") or []],
            "allocations": values.get("allocations"),
            "route_geojson": values.get("route_geojson"),
            "pending": pending(bench.graph, config),
        }
        wanted = {
            "status": "rejected_uncertainty",
            "reason": expected["reason"],
            "checklist": expected["checklist"],
            "action_required": expected["action_required"],
            "ticket_code": f"VER-{day:%Y%m%d}-0{code[-2:]}",
            "steps": GUARDRAIL_STEPS,
            "trace": expected["trace"],
            "allocations": [],
            "route_geojson": None,
            "pending": [],
        }
        diff = {key: observed[key] for key in wanted if observed[key] != wanted[key]}
        if diff:
            violations.append((code, day.isoformat(), diff))

    assert not violations, _report(violations)


# Property 7: Angka dan teks non-hold sama dengan main
# Validates: Requirements 2.4, 3.3, 8.2
def test_property_7_numbers_and_proceed_text_match_main():
    """Petak andal x d 0..10: draf dan approve dengan edit acak pada tanggal yang sama.

    Angka (forecast, allocations, route_geojson, logistics) diperiksa untuk semua d. Teks dan status
    predict_harvest_stats hanya diperiksa untuk d >= 3 (proceed). Untuk d 0..2 Validasi_Pertama
    memberi peringatan (K2): status menjadi warning dan teks ditambah satu kalimat, jadi di sana
    hanya angka yang harus sama dengan main.
    """
    cases = [(code, d) for code in RELIABLE for d in range(0, 11)]
    assert len(cases) == 110

    bench, violations = Bench(), []
    zeroed_cases = changed_buyer_sets = 0
    for index, (code, d) in enumerate(cases):
        expected = _main_numbers(code)
        snapshot, config = bench.start(day_at(code, d), [code])
        values = snapshot.values
        if pending(bench.graph, config) != ["gate_1"]:
            violations.append((code, d, "draf tidak sampai Gate 1", values.get("status")))
            continue

        diff = {key: values.get(key) for key in ("forecast", "allocations", "route_geojson", "logistics")
                if values.get(key) != expected[key]}
        if d >= 3:
            entries = [e for e in values["trace_logs"] if e["step"] == "predict_harvest_stats"]
            observed_entry = [(e["status"], e["summary"]) for e in entries]
            if observed_entry != [("ok", expected["predict_summary"])]:
                diff["predict_harvest_stats"] = observed_entry
        if diff:
            violations.append((code, d, "draf", diff))
            continue

        draft_allocations = values["allocations"]
        edits = _random_edits(random.Random(20261228 + index), draft_allocations)
        wanted = apply_gate_1_edits(draft_allocations, edits, optimizer.LogisticsParams())
        zeroed_cases += any(e["allocated_kg"] <= 0 for e in edits)
        changed_buyer_sets += len(wanted) != len(draft_allocations)

        approve(bench.graph, config, edits=edits)
        dispatched = bench.flow.dispatched
        if len(dispatched) != 1 or dispatched[0]["allocations"] != wanted or dispatched[0]["forecast"] != expected["forecast"]:
            violations.append((code, d, "dispatch", {"edits": edits, "wanted": wanted, "dispatched": dispatched}))

    assert not violations, _report(violations)
    # Generator edit benar-benar mencakup pembeli yang dikeluarkan (rute dibangun ulang).
    assert zeroed_cases > 0 and changed_buyer_sets > 0, (zeroed_cases, changed_buyer_sets)


# Property 9: Demo tersedia sepanjang masa penjurian
# Validates: Requirements 8.5
def test_property_9_auto_pick_reaches_gate_1_during_judging():
    """Setiap Hari_Ini_WIB 28 Des 2026 sampai 19 Jan 2027 (seluruh domain, 23 hari), tujuan tanpa petak.

    Petak yang dipilih planner deterministik sengaja tidak diperiksa, karena pilihannya berpindah
    menurut tanggal. Yang dijaga hanya bahwa demo selalu sampai Gate 1 dengan alokasi.
    """
    days = _dates(date(2026, 12, 28), date(2027, 1, 19))
    assert len(days) == 23

    bench, violations = Bench(), []
    for day in days:
        snapshot, config = bench.start(day, [])
        values = snapshot.values
        observed = (
            values.get("status"),
            pending(bench.graph, config),
            len(values.get("allocations") or []) > 0,
            (values.get("forecast") or {}).get("is_reliable"),
        )
        if observed != ("waiting_gate_1", ["gate_1"], True, True):
            violations.append((day.isoformat(), (values.get("plot") or {}).get("code"), observed))

    assert not violations, _report(violations)


def test_gate_2_locks_order_after_harvest_date_has_passed():
    """Gate 1 disetujui saat d = 3, Gate 2 dikunci saat perkiraan panen sudah lewat 5 hari.

    Requirement 6.7: Gate 2 berjalan tanpa Penilai_Waktu_Jual (K5), karena yang diputuskan adalah
    balasan pembeli yang sudah masuk. Balasan tiruan berbentuk BuyerReplyItem (seperti
    service.list_buyer_replies) untuk dua pembeli pertama dari alokasi draf.
    """
    code = "BRB-WNS-01"
    clock, flow = Clock(day_at(code, 3)), RecordingFlow()
    graph = build_graph(clock, flow)
    snapshot, config = draft(graph, [code])
    assert snapshot.values["status"] == "waiting_gate_1"
    assert pending(graph, config) == ["gate_1"]

    # Alokasi baru diketahui sesudah draf. RecordingFlow membaca replies saat await_buyer_replies
    # berjalan, yaitu di dalam approve, jadi balasan cukup diisi sebelum approve.
    flow.replies = [
        {
            "buyer_id": a["buyer_id"],
            "buyer_name": a["buyer_name"],
            "action": "accept",
            "agreed_kg": float(a["allocated_kg"]),
            "agreed_price_per_kg": a["offer_price_per_kg"],
            "buyer_note": None,
            "replied_at": clock.now.isoformat(),
        }
        for a in snapshot.values["allocations"][:2]
    ]
    values = approve(graph, config).values
    assert values["status"] == "waiting_gate_2"
    assert pending(graph, config) == ["gate_2"]
    assert len(flow.dispatched) == 1

    clock.set(day_at(code, -5))
    values = confirm_gate_2(graph, config).values

    assert values["status"] == "completed"
    assert pending(graph, config) == []
    order = values["final_order"]
    assert order is not None
    assert order["order_code"].startswith("ORD-BRB-")
    assert order["locked_at"] == clock.now.isoformat()  # Dikunci pada tanggal sesudah panen lewat.
    assert order["items"] == [
        {key: reply[key] for key in ("buyer_id", "buyer_name", "agreed_kg", "agreed_price_per_kg")}
        for reply in flow.replies
    ]
    assert steps(values)[-1] == ("confirm_order_gate_2", "ok")


def test_fleet_capacity_and_brb_wns_01_numbers_are_unchanged():
    """Requirement 8.3: kapasitas armada 2.500 kg tetap membatasi alokasi.

    Angka forecast BRB-WNS-01 adalah angka yang dikunci di poster dan proposal.
    """
    graph = build_graph(Clock(date(2026, 12, 28)))
    values = draft(graph, ["BRB-WNS-01"])[0].values

    assert optimizer.LogisticsParams().capacity_kg == 2500
    assert values["status"] == "waiting_gate_1"
    assert len(values["allocations"]) == 8
    assert sum(a["allocated_kg"] for a in values["allocations"]) == 2500
    forecast = values["forecast"]
    assert (forecast["volume_kg"], forecast["volume_ci_low_kg"], forecast["volume_ci_high_kg"]) == (12790, 10320, 15260)
    assert (forecast["harvest_date"], forecast["harvest_window_days"]) == ("2027-01-11", 1.5)
