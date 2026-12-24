"""Konfigurasi environment settings untuk backend AgroMatch Agent."""

import os


class Settings:
    """Placeholder pengelola variabel lingkungan aplikasi."""

    app_env: str = os.getenv("APP_ENV", "development")
    database_url: str = os.getenv("DATABASE_URL", "")
    gemini_api_key: str = os.getenv("GEMINI_API_KEY", "")
    osrm_base_url: str = os.getenv("OSRM_BASE_URL", "")
    frontend_origin: str = os.getenv("FRONTEND_ORIGIN", "http://localhost:3000")
    webhook_secret: str = os.getenv("WEBHOOK_SECRET", "")


settings = Settings()
