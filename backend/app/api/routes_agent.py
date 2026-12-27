"""Orkestrasi agen dan dua gerbang HITL (docs/api-contract.md bagian 3).

Gerbang dilanjutkan dengan Command(resume={interrupt_id: payload}), tidak pernah nilai polos,
supaya keputusan admin tidak masuk ke interrupt lain (misalnya wait_for_buyers milik P4).
"""

import threading
import time
from collections import deque
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any, Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, Request
from langgraph.types import Command
from psycopg_pool import ConnectionPool
from pydantic import BaseModel, Field, field_validator

from app.agent.buyer_flow import order_items
from app.agent.graph import GATE_1, GATE_2
from app.agent.planner import GoalRejected
from app.agent.run_store import load_run, run_response, thread_config, thread_id_for, upsert_run
from app.api.deps import get_pool
from app.clock import now_wib
from app.config import settings
from app.errors import ApiError
from app.geo.repository import GeoRepository
from app.offers import service

router = APIRouter(prefix="/api/agent", tags=["agent"])

RATE_WINDOW_SECONDS = 60.0
# Batas run yang dilanjutkan bersamaan. Tiap run memegang satu koneksi untuk kunci advisory
# sementara graf meminjam koneksi lain, jadi jumlahnya harus jauh di bawah ukuran pool (10).
_gate_slots = threading.BoundedSemaphore(3)


class SlidingWindowLimiter:
    """Pembatas sederhana dalam memori, per proses server."""

    def __init__(self, clock=time.monotonic) -> None:
        self._clock = clock
        self._hits: dict[str, deque[float]] = {}
        self._lock = threading.Lock()

    def retry_after(self, key: str, limit: int, window: float = RATE_WINDOW_SECONDS) -> float | None:
        """Catat satu permintaan. Mengembalikan detik tunggu bila batas terlampaui."""
        if limit <= 0:
            return None
        now = self._clock()
        with self._lock:
            for stale_key in [k for k, hits in self._hits.items() if hits[-1] <= now - window]:
                del self._hits[stale_key]
            hits = self._hits.setdefault(key, deque())
            while hits and hits[0] <= now - window:
                hits.popleft()
            if len(hits) >= limit:
                return round(hits[0] + window - now, 1)
            hits.append(now)
            return None

    def reset(self) -> None:
        with self._lock:
            self._hits.clear()


run_limiter = SlidingWindowLimiter()


class CreateRunRequest(BaseModel):
    goal: str = Field(min_length=3, max_length=1000)
    plot_codes: list[str] = Field(default_factory=list, max_length=12)

    @field_validator("goal")
    @classmethod
    def strip_goal(cls, value: str) -> str:
        if len(value.strip()) < 3:
            raise ValueError("goal minimal 3 karakter")
        return value.strip()

    @field_validator("plot_codes")
    @classmethod
    def normalize_codes(cls, codes: list[str]) -> list[str]:
        return list(dict.fromkeys(c.strip().upper() for c in codes if c.strip()))


class EditedAllocation(BaseModel):
    buyer_id: str = Field(min_length=1, max_length=64)
    # 0 berarti pembeli dikeluarkan dari penawaran (ApprovalGate1 mengizinkannya).
    allocated_kg: float = Field(ge=0, le=1_000_000)
    offer_price_per_kg: int = Field(ge=0, le=1_000_000)


class Gate1Request(BaseModel):
    decision: Literal["approve", "reject"]
    admin_note: str | None = Field(default=None, max_length=500)
    edited_allocations: list[EditedAllocation] | None = Field(default=None, max_length=50)


class Gate2Request(BaseModel):
    decision: Literal["confirm_order", "cancel"]
    admin_note: str | None = Field(default=None, max_length=500)
    excluded_buyer_ids: list[str] = Field(default_factory=list, max_length=50)


@router.post("/runs")
def create_run(payload: CreateRunRequest, request: Request) -> dict[str, Any]:
    """Jalankan agen sampai berhenti di waiting_gate_1 atau rejected_uncertainty."""
    client = request.client.host if request.client else "unknown"
    wait = run_limiter.retry_after(client, settings.agent_runs_per_minute)
    if wait is not None:
        raise ApiError(
            429,
            "RATE_LIMITED",
            f"Terlalu banyak run baru. Coba lagi dalam {wait:g} detik.",
            {"retry_after_seconds": wait, "limit_per_minute": settings.agent_runs_per_minute},
        )
    pool = get_pool(request)
    graph = _graph(request)
    if payload.plot_codes:
        unknown = sorted(set(payload.plot_codes) - GeoRepository(pool).existing_plot_codes(payload.plot_codes))
        if unknown:
            raise ApiError(404, "PLOT_NOT_FOUND", f"Petak {', '.join(unknown)} tidak ditemukan.", {"plot_codes": unknown})

    run_id = uuid4()
    initial = {
        "run_id": str(run_id),
        "thread_id": thread_id_for(run_id),
        "status": "running",
        "goal": payload.goal,
        "plot_codes": payload.plot_codes,
        "trace_logs": [],
        "allocations": [],
        "buyer_replies": [],
        "forecast": None,
        "route_geojson": None,
        "uncertainty_alert": None,
        "final_order": None,
    }
    try:
        graph.invoke(initial, thread_config(run_id))
    except GoalRejected as exc:
        graph.discard(run_id)
        raise ApiError(422, "GOAL_REJECTED", str(exc), {"reason": exc.reason}) from None
    return run_response(graph.get_state(thread_config(run_id)).values)


@router.get("/runs/{run_id}")
def get_run(run_id: UUID, request: Request) -> dict[str, Any]:
    """State terbaru dari agent_runs. Bila barisnya belum ada, dibuat dari checkpoint."""
    pool = get_pool(request)
    run = load_run(pool, run_id)
    if run is not None:
        return run
    graph = request.app.state.agent_graph
    values = graph.get_state(thread_config(run_id)).values if graph is not None else {}
    if not values:
        raise ApiError(404, "RUN_NOT_FOUND", "Run tidak ditemukan.", {"run_id": str(run_id)})
    upsert_run(pool, values)
    return run_response(values)


@router.post("/runs/{run_id}/approve-gate-1")
def approve_gate_1(run_id: UUID, payload: Gate1Request, request: Request) -> dict[str, Any]:
    pool = get_pool(request)
    graph = _graph(request)
    decision = payload.model_dump(mode="json", exclude_none=True)
    with _run_lock(pool, run_id):
        values, interrupt_id = _pending_gate(graph, run_id, GATE_1, "waiting_gate_1")
        if payload.decision == "approve":
            _validate_gate_1_edits(values, payload.edited_allocations or [])
        graph.invoke(Command(resume={interrupt_id: decision}), thread_config(run_id))
    values = graph.get_state(thread_config(run_id)).values

    offers = []
    if values["status"] in ("waiting_buyer", "waiting_gate_2"):
        offers = service.list_run_offers(pool, run_id).offers
    return {
        "run_id": str(run_id),
        "status": values["status"],
        "offers_dispatched": len(offers),
        # Kontrak lama memakai /buyer-reply/{run_id}. Portal P4 memakai token per pembeli,
        # jadi tautan per pembeli ada di "offers" dan ini hanya tautan pembeli pertama.
        "buyer_portal_url": offers[0].portal_path if offers else None,
        "dispatched_at": now_wib().isoformat() if offers else None,
        "offers": [
            {"buyer_id": str(o.buyer_id), "buyer_name": o.buyer_name, "portal_path": o.portal_path, "notified": o.notified}
            for o in offers
        ],
    }


@router.post("/runs/{run_id}/approve-gate-2")
def approve_gate_2(run_id: UUID, payload: Gate2Request, request: Request) -> dict[str, Any]:
    pool = get_pool(request)
    graph = _graph(request)
    decision = payload.model_dump(mode="json", exclude_none=True)
    with _run_lock(pool, run_id):
        values, interrupt_id = _pending_gate(graph, run_id, GATE_2, "waiting_gate_2")
        if payload.decision == "confirm_order" and not order_items(
            values.get("buyer_replies") or [], payload.excluded_buyer_ids
        ):
            raise ApiError(
                422,
                "NO_ORDER_ITEMS",
                "Tidak ada pembeli yang setuju untuk dimasukkan ke pesanan. Pilih batalkan.",
            )
        graph.invoke(Command(resume={interrupt_id: decision}), thread_config(run_id))
    values = graph.get_state(thread_config(run_id)).values
    return {"run_id": str(run_id), "status": values["status"], "final_order": values.get("final_order")}


def _graph(request: Request) -> Any:
    graph = request.app.state.agent_graph
    if graph is None:
        raise ApiError(503, "AGENT_NOT_READY", "Agen belum aktif di server ini.")
    return graph


@contextmanager
def _run_lock(pool: ConnectionPool, run_id: UUID) -> Iterator[None]:
    """Satu keputusan per run pada satu waktu, juga lintas proses server.

    Kuncinya sama dengan continue_run milik P4, jadi gerbang admin dan lanjutan otomatis dari
    webhook tidak pernah berjalan bersamaan untuk run yang sama.
    """
    with _gate_slots, pool.connection() as conn, conn.transaction():
        conn.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))", (str(run_id),))
        yield


def _pending_gate(graph: Any, run_id: UUID, gate: str, expected_status: str) -> tuple[dict[str, Any], str]:
    snapshot = graph.get_state(thread_config(run_id))
    if not snapshot.values:
        raise ApiError(404, "RUN_NOT_FOUND", "Run tidak ditemukan.", {"run_id": str(run_id)})
    status = snapshot.values.get("status")
    pending = [
        item
        for task in snapshot.tasks
        for item in task.interrupts
        if isinstance(item.value, dict) and item.value.get("type") == gate
    ]
    if status != expected_status or not pending:
        label = "Gate 1" if gate == GATE_1 else "Gate 2"
        raise ApiError(
            409,
            "INVALID_STATE_TRANSITION",
            f"Run ini tidak sedang menunggu persetujuan {label}.",
            {"current_status": status},
        )
    return snapshot.values, pending[0].id


def _validate_gate_1_edits(values: dict[str, Any], edits: list[EditedAllocation]) -> None:
    allocations = {a["buyer_id"]: a for a in values.get("allocations") or []}
    unknown = sorted({e.buyer_id for e in edits} - allocations.keys())
    if unknown:
        raise ApiError(
            422, "UNKNOWN_BUYER", "Edit hanya boleh untuk pembeli di daftar alokasi.", {"buyer_ids": unknown}
        )
    free_price = [e.buyer_id for e in edits if e.allocated_kg > 0 and e.offer_price_per_kg <= 0]
    if free_price:
        raise ApiError(
            422, "INVALID_OFFER_PRICE", "Harga tawar harus lebih dari 0 untuk pembeli yang diberi alokasi.",
            {"buyer_ids": free_price},
        )
    final_kg = {buyer_id: a["allocated_kg"] for buyer_id, a in allocations.items()}
    final_kg.update({e.buyer_id: e.allocated_kg for e in edits})
    if not any(kg > 0 for kg in final_kg.values()):
        raise ApiError(
            422, "NO_ALLOCATIONS", "Minimal satu pembeli harus mendapat alokasi lebih dari 0 kg. Pilih tolak bila tidak ingin mengirim."
        )
    # Admin boleh melebihi estimasi tengah (UI hanya memberi catatan), tetapi tidak batas atas interval.
    ceiling = (values.get("forecast") or {}).get("volume_ci_high_kg")
    total = sum(final_kg.values())
    if ceiling is not None and total > ceiling:
        raise ApiError(
            422,
            "ALLOCATION_ABOVE_FORECAST",
            f"Total alokasi {total:g} kg melebihi batas atas estimasi panen {ceiling:g} kg.",
            {"total_kg": total, "volume_ci_high_kg": ceiling},
        )
