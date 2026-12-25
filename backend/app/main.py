"""Entrypoint FastAPI, CORS, dan siklus hidup koneksi untuk Sora (SoraGeo)."""

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.agent.graph import create_agent_graph
from app.api import routes_agent, routes_geo, routes_offers, routes_webhook
from app.config import settings
from app.db import create_pool
from app.errors import register_error_handlers

logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    app.state.pool = None
    app.state.agent_graph = None
    if not settings.database_url:
        logger.warning("DATABASE_URL kosong. Endpoint yang butuh database akan membalas 503.")
        yield
        return

    pool = create_pool(settings.database_url)
    pool.open()
    app.state.pool = pool
    try:
        app.state.agent_graph = create_agent_graph(pool, settings)
    except Exception:
        # Peta dan portal pembeli tetap jalan; /health melaporkan agent: not_ready.
        logger.exception("Graf agen gagal dibuat.")
    if not settings.gemini_api_key:
        logger.warning("GEMINI_API_KEY kosong. Planner deterministik dipakai.")
    yield
    pool.close()


app = FastAPI(
    title="Sora (SoraGeo) API",
    version="0.1.0",
    description="API geospasial koperasi hortikultura berbasis agentic AI.",
    lifespan=lifespan,
)

register_error_handlers(app)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.frontend_origins,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(routes_geo.router)
app.include_router(routes_agent.router)
app.include_router(routes_offers.router)
app.include_router(routes_webhook.router)


@app.get("/health")
def health_check(request: Request) -> JSONResponse:
    """200 bila server dan database siap, 503 bila database tidak terjangkau."""
    pool = request.app.state.pool
    database = "not_configured"
    if pool is not None:
        try:
            with pool.connection(timeout=5) as conn:
                conn.execute("SELECT 1")
            database = "ok"
        except Exception:
            logger.exception("Cek database gagal.")
            database = "unreachable"
    agent = "ok" if request.app.state.agent_graph is not None else "not_ready"
    healthy = database == "ok"
    return JSONResponse(
        status_code=200 if healthy else 503,
        content={"status": "ok" if healthy else "degraded", "database": database, "agent": agent},
    )
