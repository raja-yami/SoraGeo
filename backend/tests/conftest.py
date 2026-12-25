"""Test memakai PostgreSQL sungguhan. Set TEST_DATABASE_URL ke database kosong.

Tabel offers dan checkpoint di database itu akan dihapus dan dibuat ulang.
"""

import os
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

TEST_DATABASE_URL = os.environ.get("TEST_DATABASE_URL", "")
DB_DIR = Path(__file__).resolve().parents[2] / "db"
OFFERS_SQL = DB_DIR / "offers.sql"


@pytest.fixture(scope="session")
def database_url() -> str:
    if not TEST_DATABASE_URL:
        pytest.skip("TEST_DATABASE_URL belum diisi")
    return TEST_DATABASE_URL


@pytest.fixture(scope="session")
def _tables(database_url):
    import psycopg

    from app.db import create_checkpointer, create_pool

    with psycopg.connect(database_url, autocommit=True) as conn:
        conn.execute("DROP TABLE IF EXISTS offers, offer_rounds CASCADE")
        conn.execute(OFFERS_SQL.read_text(encoding="utf-8"))
    with create_pool(database_url) as pool:
        create_checkpointer(pool).setup()


@pytest.fixture
def client(database_url, _tables, monkeypatch):
    from app.config import settings

    monkeypatch.setattr(settings, "database_url", database_url)
    monkeypatch.setattr(settings, "telegram_bot_token", "")
    from tests.mini_app import app

    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture(scope="session")
def geo_tables(database_url):
    """schema.sql dan seed.sql (P2). Butuh ekstensi PostGIS di database tes. Idempoten."""
    import psycopg

    with psycopg.connect(database_url, autocommit=True) as conn:
        try:
            conn.execute("CREATE EXTENSION IF NOT EXISTS postgis")
        except psycopg.Error as exc:
            pytest.skip(f"PostGIS tidak tersedia di TEST_DATABASE_URL: {type(exc).__name__}")
        for name in ("schema.sql", "seed.sql"):
            conn.execute((DB_DIR / name).read_text(encoding="utf-8"))


@pytest.fixture
def app_client(database_url, _tables, geo_tables, monkeypatch):
    """Aplikasi asli (app.main) dengan graf asli, tanpa Gemini, OSRM, atau Telegram."""
    from app.api.routes_agent import run_limiter
    from app.config import settings

    monkeypatch.setattr(settings, "database_url", database_url)
    monkeypatch.setattr(settings, "gemini_api_key", "")
    monkeypatch.setattr(settings, "osrm_base_url", "")
    monkeypatch.setattr(settings, "telegram_bot_token", "")
    monkeypatch.setattr(settings, "agent_runs_per_minute", 0)
    run_limiter.reset()
    from app.main import app

    with TestClient(app) as test_client:
        yield test_client
