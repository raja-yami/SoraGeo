"""Aplikasi utama tetap bisa menyala walau database atau graf belum siap."""

from fastapi.testclient import TestClient

from app.config import Settings, settings
from app.main import app


def test_starts_without_database(monkeypatch):
    monkeypatch.setattr(settings, "database_url", "")
    with TestClient(app) as client:
        assert client.get("/health").status_code == 503
        response = client.get("/api/offers/token-apa-saja")
        assert (response.status_code, response.json()["error_code"]) == (503, "DATABASE_NOT_CONFIGURED")


def test_starts_with_database(database_url, _tables, monkeypatch):
    monkeypatch.setattr(settings, "database_url", database_url)
    with TestClient(app) as client:
        assert client.get("/health").json()["database"] == "ok"
        assert client.get("/api/offers/token-apa-saja").json()["error_code"] == "OFFER_NOT_FOUND"


def test_frontend_origin_accepts_several():
    config = Settings(_env_file=None, frontend_origin="https://sora.vercel.app/, http://localhost:3000")
    assert config.frontend_origins == ["https://sora.vercel.app", "http://localhost:3000"]
    assert config.portal_base_url == "https://sora.vercel.app"


def test_every_error_uses_the_standard_format(database_url, _tables, monkeypatch):
    """Termasuk galat tak terduga, dan browser harus boleh membacanya (header CORS)."""
    from app.offers import service

    def broken(*_args):
        raise RuntimeError("tidak terduga")

    monkeypatch.setattr(settings, "database_url", database_url)
    monkeypatch.setattr(service, "get_public_offer", broken)
    origin = {"Origin": settings.frontend_origins[0]}
    with TestClient(app) as client:
        unexpected = client.get("/api/offers/token-apa-saja", headers=origin)
        unknown = client.get("/api/tidak-ada", headers=origin)
    for response, status, code in ((unexpected, 500, "INTERNAL_ERROR"), (unknown, 404, "HTTP_404")):
        assert (response.status_code, response.json()["error_code"]) == (status, code)
        assert set(response.json()) == {"error_code", "message", "detail"}
        assert response.headers["access-control-allow-origin"] == origin["Origin"]
    assert unknown.json()["message"] == "Alamat ini tidak ada di server."
