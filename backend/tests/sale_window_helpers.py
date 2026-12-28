"""Helper tes validasi tanggal panen (spec p1-day2-sale-window-review, Paket A).

Graf asli dirakit dengan FakeRepo, InMemorySaver, Planner(None), osrm=None, dan BuyerFlow tiruan,
jadi tidak ada database, Gemini, OSRM, atau Telegram. Jam WIB bisa diganti antara pembuatan draf
dan persetujuan Gate 1. Berkas ini bukan berkas tes: pytest tidak mengoleksinya.
"""

from copy import deepcopy
from datetime import date, datetime, time, timedelta
from functools import cache
from typing import Any
from uuid import uuid4

from langgraph.checkpoint.memory import InMemorySaver
from langgraph.types import Command
from tests.seed_replica import PLOTS, FakeRepo, ndvi_series

from app.agent.buyer_flow import BuyerFlow
from app.agent.graph import GATE_1, GATE_2, build_agent_graph
from app.agent.planner import Planner
from app.clock import WIB
from app.offers.notifier import TelegramNotifier
from app.quant.ndvi_forecast import HarvestForecast, forecast_harvest

AUTO_GOAL = "Siap panen kapan dan jual ke siapa?"


class Clock:
    """Jam agen untuk tes. Tanggal polos menjadi pukul 09.00 WIB.

    Waktu berzona disimpan apa adanya (tidak diubah ke WIB), supaya tes bisa memeriksa bahwa graf
    sendiri yang mengubahnya ke WIB. Waktu tanpa zona ditolak agar salah tulis di tes cepat terlihat.
    """

    def __init__(self, moment: date | datetime, hour: int = 9, minute: int = 0) -> None:
        self.set(moment, hour, minute)

    def set(self, moment: date | datetime, hour: int = 9, minute: int = 0) -> None:
        if isinstance(moment, datetime):
            if moment.tzinfo is None or moment.utcoffset() is None:
                raise ValueError("Clock butuh waktu berzona.")
            self.now = moment
        else:
            self.now = datetime.combine(moment, time(hour, minute), WIB)

    def __call__(self) -> datetime:
        return self.now


class RecordingFlow(BuyerFlow):
    """BuyerFlow tiruan yang hanya mencatat panggilan.

    Tiruan ini tidak memanggil interrupt wait_for_buyers, tidak membuat offer_rounds atau offers,
    dan tidak mengirim Telegram. await_buyer_replies langsung mengembalikan balasan dari konstruktor,
    sehingga graf berhenti berikutnya di Gate 2.
    """

    def __init__(self, replies: list[dict[str, Any]] | None = None) -> None:
        super().__init__(None, TelegramNotifier("", "", ""), 72)
        self.replies = list(replies or [])
        self.dispatched: list[dict[str, Any]] = []
        self.awaited: list[str] = []

    def dispatch_offers(self, state) -> dict[str, Any]:
        self.dispatched.append({
            "allocations": deepcopy(state.get("allocations")),
            "forecast": deepcopy(state.get("forecast")),
        })
        return {"status": "waiting_buyer"}

    def await_buyer_replies(self, state) -> dict[str, Any]:
        self.awaited.append(state["run_id"])
        return {"status": "waiting_gate_2", "buyer_replies": deepcopy(self.replies)}


def build_graph(clock, flow: BuyerFlow | None = None, repo: Any = None, checkpointer: Any = None):
    """Graf asli dengan dependensi tiruan. Beri checkpointer yang sama untuk meniru restart."""
    return build_agent_graph(
        repo=FakeRepo() if repo is None else repo,
        buyer_flow=RecordingFlow() if flow is None else flow,
        planner=Planner(None),
        osrm=None,
        checkpointer=InMemorySaver() if checkpointer is None else checkpointer,
        clock=clock,
    )


def draft(graph, plot_codes: list[str], goal: str = AUTO_GOAL, run_id: str | None = None):
    """Mulai run sampai graf berhenti (Gate 1 atau END). Mengembalikan (snapshot, config)."""
    run_id = run_id or str(uuid4())
    thread_id = f"thread-{run_id}"
    config = {"configurable": {"thread_id": thread_id}}
    graph.invoke(
        {"run_id": run_id, "thread_id": thread_id, "status": "running", "goal": goal, "plot_codes": plot_codes},
        config,
    )
    return graph.get_state(config), config


def pending(graph, config) -> list[str]:
    """Tipe interrupt yang sedang menunggu, misalnya ["gate_1"]. Kosong bila run sudah berakhir."""
    snapshot = graph.get_state(config)
    return [
        i.value.get("type") if isinstance(i.value, dict) else str(i.value)
        for task in snapshot.tasks
        for i in task.interrupts
    ]


def approve(graph, config, edits: list[dict[str, Any]] | None = None, note: str | None = None):
    """Setujui Gate 1 dengan bentuk payload yang sama dengan route (model_dump exclude_none)."""
    payload: dict[str, Any] = {"decision": "approve"}
    if note is not None:
        payload["admin_note"] = note
    if edits is not None:
        payload["edited_allocations"] = edits
    return _resume(graph, config, GATE_1, payload)


def reject(graph, config):
    return _resume(graph, config, GATE_1, {"decision": "reject"})


def confirm_gate_2(graph, config, excluded: list[str] | None = None):
    return _resume(graph, config, GATE_2, {"decision": "confirm_order", "excluded_buyer_ids": list(excluded or [])})


def _resume(graph, config, gate: str, payload: dict[str, Any]):
    """Resume selalu lewat id interrupt, tidak pernah nilai polos (aturan arsitektur)."""
    snapshot = graph.get_state(config)
    waiting = [
        i for task in snapshot.tasks for i in task.interrupts
        if isinstance(i.value, dict) and i.value.get("type") == gate
    ]
    if not waiting:
        raise AssertionError(f"Tidak ada interrupt {gate} yang menunggu. Yang menunggu: {pending(graph, config)}")
    graph.invoke(Command(resume={waiting[0].id: payload}), config)
    return graph.get_state(config)


@cache
def forecast_of(code: str) -> HarvestForecast:
    """Forecast petak seed menurut app/quant, sama dengan yang dihitung graf."""
    plot = PLOTS[code]
    return forecast_harvest(ndvi_series(code), plot["area_ha"], plot["commodity"])


def harvest_of(code: str) -> date:
    return forecast_of(code).harvest_date


def day_at(code: str, days_to_harvest: int) -> date:
    """Tanggal saat sisa hari ke perkiraan panen petak itu sama dengan days_to_harvest."""
    return harvest_of(code) - timedelta(days=days_to_harvest)


def steps(values: dict[str, Any]) -> list[tuple[str, str]]:
    return [(log["step"], log["status"]) for log in values.get("trace_logs") or []]
