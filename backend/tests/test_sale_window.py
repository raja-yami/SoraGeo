"""Penilai_Waktu_Jual (app.quant.sale_window): klasifikasi waktu jual dan tanggal WIB.

Tes property memakai enumerasi lengkap dengan pytest, tanpa Hypothesis (keputusan K8).
"""

import ast
import dataclasses
import json
import math
import subprocess
import sys
from datetime import date, datetime, timedelta, timezone, tzinfo
from pathlib import Path

import pytest

from app.clock import WIB
from app.quant import sale_window
from app.quant.sale_window import SaleTiming, assess_sale_timing, wib_date

BACKEND = Path(__file__).resolve().parents[1]
TODAY = date(2027, 1, 10)
DAY_RANGE = range(-60, 61)
WINDOWS = (0.0, 0.5, 1.0, 1.5, 2.9, 3.0)
LEADS = (1, 2, 3, 5)
STATE_KEYS = {
    "checked_at",
    "today",
    "harvest_date",
    "days_to_harvest",
    "window_days",
    "lead_days",
    "action",
    "window_includes_today",
}


def reference_timing(days: int, window: float, lead: int) -> tuple[str, bool]:
    """Model acuan yang ditulis ulang dari Requirement 1, tidak memakai kode modul."""
    if days in range(-60, 0):
        action = "hold"
    elif days in range(0, lead):
        action = "warn"
    else:
        action = "proceed"
    # d - w <= 0 <= d + w setara dengan |d| <= w untuk w >= 0.
    return action, abs(days) <= window


# Property 1: Klasifikasi waktu jual sesuai model acuan
# Validates: Requirements 1.1, 1.2, 1.3, 1.4, 1.5
def test_property_1_classification_matches_reference_model():
    mismatches = []
    cases = 0
    for days in DAY_RANGE:
        harvest = TODAY + timedelta(days=days)
        for window in WINDOWS:
            for lead in LEADS:
                cases += 1
                result = assess_sale_timing(harvest, window, TODAY, lead)
                action, includes_today = reference_timing(days, window, lead)
                expected = (TODAY, harvest, days, window, lead, action, includes_today)
                actual = (
                    result.today,
                    result.harvest_date,
                    result.days_to_harvest,
                    result.window_days,
                    result.lead_days,
                    result.action,
                    result.window_includes_today,
                )
                if actual != expected or type(result.days_to_harvest) is not int:
                    mismatches.append((days, window, lead, actual, expected))
    assert cases == 2_904
    assert mismatches == []


ZONES = {
    "UTC": timezone.utc,
    "WIB": WIB,
    "UTC+8": timezone(timedelta(hours=8)),
    "UTC-5": timezone(timedelta(hours=-5)),
    "UTC+14": timezone(timedelta(hours=14)),
}


# Property 2: Tanggal WIB dari zona apa pun
# Validates: Requirements 1.6, 7.5
def test_property_2_wib_date_from_any_zone():
    start = datetime(2027, 1, 9, 12, 0, tzinfo=WIB)
    instants = [start + timedelta(minutes=30 * i) for i in range(145)]
    assert instants[-1] == datetime(2027, 1, 12, 12, 0, tzinfo=WIB)

    mismatches = []
    cases = 0
    local_date_differs = 0
    for instant in instants:
        # Acuan independen: jam UTC ditambah tujuh jam, tanpa astimezone ke WIB.
        reference = (instant.astimezone(timezone.utc).replace(tzinfo=None) + timedelta(hours=7)).date()
        dates_per_zone = set()
        for name, zone in ZONES.items():
            cases += 1
            moment = instant.astimezone(zone)
            got = wib_date(moment)
            dates_per_zone.add(got)
            if got != moment.astimezone(WIB).date() or got != reference:
                mismatches.append((instant.isoformat(), name, got, reference))
            if moment.date() != got:
                local_date_differs += 1
        if dates_per_zone != {reference}:
            mismatches.append((instant.isoformat(), "beda antar zona", dates_per_zone, reference))
    assert cases == 725
    assert mismatches == []
    # Tanggal lokal zona lain kadang berbeda dari tanggal WIB, jadi konversi benar-benar diuji.
    assert local_date_differs > 0


@pytest.mark.parametrize("window", [-0.1, math.nan, math.inf, -math.inf])
def test_rejects_invalid_window(window):
    with pytest.raises(ValueError):
        assess_sale_timing(TODAY, window, TODAY, 3)


@pytest.mark.parametrize("lead", [0, -1, True, 2.0])
def test_rejects_invalid_lead(lead):
    with pytest.raises(ValueError):
        assess_sale_timing(TODAY, 1.0, TODAY, lead)


def test_rejects_datetime_instead_of_date():
    moment = datetime(2027, 1, 10, 9, 0, tzinfo=WIB)
    with pytest.raises(ValueError):
        assess_sale_timing(moment, 1.0, TODAY, 3)
    with pytest.raises(ValueError):
        assess_sale_timing(TODAY, 1.0, moment, 3)


class _NoOffset(tzinfo):
    def utcoffset(self, dt):
        return None

    def dst(self, dt):
        return None


@pytest.mark.parametrize(
    "moment",
    [datetime(2027, 1, 10, 9, 0), datetime(2027, 1, 10, 9, 0, tzinfo=_NoOffset())],
    ids=["naive", "tanpa-offset"],
)
def test_wib_date_rejects_time_without_zone(moment):
    with pytest.raises(ValueError):
        wib_date(moment)


def test_wib_midnight_changes_date_and_decision():
    before = datetime(2027, 1, 10, 23, 59, tzinfo=WIB)
    after = datetime(2027, 1, 11, 0, 0, tzinfo=WIB)
    assert wib_date(before) == date(2027, 1, 10)
    assert wib_date(after) == date(2027, 1, 11)

    harvest = date(2027, 1, 10)
    assert assess_sale_timing(harvest, 1.0, wib_date(before), 3).action == "warn"
    assert assess_sale_timing(harvest, 1.0, wib_date(after), 3).action == "hold"


def test_utc_moments_around_wib_midnight():
    assert wib_date(datetime(2027, 1, 10, 16, 59, tzinfo=timezone.utc)) == date(2027, 1, 10)
    assert wib_date(datetime(2027, 1, 10, 17, 0, tzinfo=timezone.utc)) == date(2027, 1, 11)


def test_to_state_has_exact_keys_and_is_json_serializable():
    timing = assess_sale_timing(date(2027, 1, 11), 1.5, date(2027, 1, 17), 3)
    state = timing.to_state("gate_1")
    assert set(state) == STATE_KEYS
    assert state == {
        "checked_at": "gate_1",
        "today": "2027-01-17",
        "harvest_date": "2027-01-11",
        "days_to_harvest": -6,
        "window_days": 1.5,
        "lead_days": 3,
        "action": "hold",
        "window_includes_today": False,
    }
    assert json.loads(json.dumps(timing.to_state("draft")))["checked_at"] == "draft"


@pytest.mark.parametrize("checked_at", ["approve", "gate_2", "", None])
def test_to_state_rejects_unknown_checkpoint(checked_at):
    timing = assess_sale_timing(TODAY, 1.0, TODAY, 3)
    with pytest.raises(ValueError):
        timing.to_state(checked_at)


def test_sale_timing_is_frozen():
    timing = assess_sale_timing(TODAY, 1.0, TODAY, 3)
    assert isinstance(timing, SaleTiming)
    with pytest.raises(dataclasses.FrozenInstanceError):
        timing.action = "proceed"


def test_same_input_gives_same_result():
    args = (date(2027, 1, 11), 1.5, date(2027, 1, 10), 3)
    first = assess_sale_timing(*args)
    assert all(assess_sale_timing(*args) == first for _ in range(5))
    assert first.to_state("draft") == assess_sale_timing(*args).to_state("draft")


FORBIDDEN_MODULES = ("app.agent", "app.db", "httpx", "psycopg", "time")


def test_module_imports_only_stdlib_and_clock():
    source = Path(sale_window.__file__).read_text(encoding="utf-8")
    tree = ast.parse(source)
    imported = []
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            imported += [alias.name for alias in node.names]
        elif isinstance(node, ast.ImportFrom):
            imported.append(node.module or "")
    assert "app.clock" in imported
    for module in imported:
        root = module.split(".")[0]
        assert module == "app.clock" or root in sys.stdlib_module_names, module
        assert not any(module == bad or module.startswith(bad + ".") for bad in FORBIDDEN_MODULES), module

    clock_calls = [
        node.func.attr
        for node in ast.walk(tree)
        if isinstance(node, ast.Call)
        and isinstance(node.func, ast.Attribute)
        and node.func.attr in {"now", "today", "utcnow", "now_wib"}
    ]
    assert clock_calls == []
    assert ".now(" not in source and ".today(" not in source


def test_import_does_not_load_agent_db_or_network():
    probe = (
        "import sys, app.quant.sale_window\n"
        "bad = ('app.agent', 'app.db', 'httpx', 'psycopg')\n"
        "print(sorted(m for m in sys.modules if m in bad or m.startswith(tuple(b + '.' for b in bad))))\n"
    )
    result = subprocess.run(
        [sys.executable, "-c", probe], cwd=BACKEND, capture_output=True, text=True, check=True
    )
    assert result.stdout.strip() == "[]"
