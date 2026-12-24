"""Entrypoint FastAPI dan konfigurasi CORS untuk AgroMatch Agent."""

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.config import settings

app = FastAPI(
    title="AgroMatch Agent API",
    version="0.1.0",
    description="Boilerplate API geospasial koperasi hortikultura berbasis agentic AI.",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[settings.frontend_origin],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
def health_check() -> dict[str, str]:
    """Endpoint cek kesehatan dasar layanan."""
    return {"status": "ok"}


# TODO: Daftarkan router saat implementasi dimulai:
# from app.api import routes_agent, routes_geo, routes_webhook
# app.include_router(routes_agent.router)
# app.include_router(routes_geo.router)
# app.include_router(routes_webhook.router)
