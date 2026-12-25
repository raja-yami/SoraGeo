"""Server tiruan yang mengikuti docs/api-contract.md, memakai graf dari mini_graph.py.

Kegunaan: mencoba dashboard, portal pembeli, dan smoke_test.py sebelum routes_agent.py dan
routes_geo.py selesai.
    uvicorn tests.mini_app:app --port 8000

Jangan di-deploy dan jangan direkam untuk video demo: angka panennya tidak dihitung.
"""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from typing import Any
from uuid import UUID, uuid4

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from langgraph.types import Command

from app.agent.buyer_flow import BuyerFlow
from app.api import routes_offers, routes_webhook
from app.config import settings
from app.db import create_checkpointer, create_pool
from app.errors import ApiError, register_error_handlers
from app.offers import service
from app.offers.notifier import TelegramNotifier
from tests.mini_graph import DEMO, build_mini_graph


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    with create_pool(settings.database_url) as pool:
        notifier = TelegramNotifier(
            settings.telegram_bot_token, settings.telegram_demo_chat_id, settings.portal_base_url
        )
        buyer = BuyerFlow(pool, notifier, settings.offer_ttl_hours)
        app.state.pool = pool
        app.state.agent_graph = build_mini_graph(buyer, create_checkpointer(pool))
        yield


app = FastAPI(title="Sora mini app (tiruan)", lifespan=lifespan)
register_error_handlers(app)
app.add_middleware(
    CORSMiddleware, allow_origins=settings.frontend_origins, allow_methods=["*"], allow_headers=["*"]
)
app.include_router(routes_offers.router)
app.include_router(routes_webhook.router)


def _config(run_id: UUID) -> dict:
    return {"configurable": {"thread_id": f"thread-{run_id}"}}


def _run(request: Request, run_id: UUID) -> dict[str, Any]:
    values = request.app.state.agent_graph.get_state(_config(run_id)).values
    if not values:
        raise ApiError(404, "RUN_NOT_FOUND", "Run tidak ditemukan.")
    defaults = {"forecast": None, "route_geojson": None, "uncertainty_alert": None, "buyer_replies": [], "final_order": None}
    return {**defaults, **values}


def _resume_gate(request: Request, run_id: UUID, expected: str, decision: dict) -> dict[str, Any]:
    status = _run(request, run_id)["status"]
    if status != expected:
        raise ApiError(409, "INVALID_STATE_TRANSITION", f"Run ini tidak sedang {expected}.", {"current_status": status})
    graph = request.app.state.agent_graph
    pending = graph.get_state(_config(run_id)).tasks[0].interrupts[0]
    graph.invoke(Command(resume={pending.id: decision}), _config(run_id))
    return _run(request, run_id)


@app.get("/health")
def health() -> dict:
    return {"status": "ok", "database": "ok", "agent": "ok"}


@app.get("/api/geo/plots")
def plots() -> dict:
    return DEMO["plots"]


@app.get("/api/geo/buyers")
def buyers() -> dict:
    return DEMO["buyers"]


@app.get("/api/geo/market-prices")
def market_prices() -> dict:
    return DEMO["market_price"]


@app.post("/api/agent/runs")
def create_run(payload: dict[str, Any], request: Request) -> dict:
    run_id = uuid4()
    state = {
        "run_id": str(run_id),
        "thread_id": f"thread-{run_id}",
        "status": "running",
        "goal": payload["goal"],
        "plot_codes": payload.get("plot_codes") or [],
    }
    request.app.state.agent_graph.invoke(state, _config(run_id))
    return _run(request, run_id)


@app.get("/api/agent/runs/{run_id}")
def get_run(run_id: UUID, request: Request) -> dict:
    return _run(request, run_id)


@app.post("/api/agent/runs/{run_id}/approve-gate-1")
def approve_gate_1(run_id: UUID, payload: dict[str, Any], request: Request) -> dict:
    run = _resume_gate(request, run_id, "waiting_gate_1", payload)
    offers = []
    if run["status"] == "waiting_buyer":
        offers = service.list_run_offers(request.app.state.pool, run_id).offers
    return {
        "run_id": str(run_id),
        "status": run["status"],
        "offers_dispatched": len(offers),
        "offers": [
            {"buyer_id": o.buyer_id, "buyer_name": o.buyer_name, "portal_path": o.portal_path} for o in offers
        ],
        "dispatched_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
    }


@app.post("/api/agent/runs/{run_id}/approve-gate-2")
def approve_gate_2(run_id: UUID, payload: dict[str, Any], request: Request) -> dict:
    run = _resume_gate(request, run_id, "waiting_gate_2", payload)
    return {"run_id": str(run_id), "status": run["status"], "final_order": run["final_order"]}
