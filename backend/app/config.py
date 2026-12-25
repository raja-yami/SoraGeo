"""Konfigurasi backend Sora (SoraGeo), dibaca dari environment atau backend/.env."""

from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parent.parent


class Settings(BaseSettings):
    """Nama field sama dengan nama variabel di .env.example (huruf besar)."""

    model_config = SettingsConfigDict(env_file=BACKEND_DIR / ".env", extra="ignore")

    app_env: str = "development"
    database_url: str = ""
    gemini_api_key: str = ""
    # Model bisa diganti tanpa ubah kode. Bila model tidak tersedia, planner deterministik dipakai.
    gemini_model: str = "gemini-4-hydrogen"
    gemini_timeout_seconds: float = 15
    osrm_base_url: str = "https://router.project-osrm.org"

    # Batas POST /api/agent/runs per alamat klien per menit, untuk menjaga kuota Gemini. 0 = mati.
    agent_runs_per_minute: int = 5

    # Boleh lebih dari satu, dipisah koma. Yang pertama dipakai untuk tautan pembeli.
    frontend_origin: str = "http://localhost:3000"

    # Kosongkan keduanya bila tidak memakai Telegram.
    telegram_bot_token: str = ""
    telegram_demo_chat_id: str = ""

    offer_ttl_hours: int = 72

    @property
    def frontend_origins(self) -> list[str]:
        return [o.strip().rstrip("/") for o in self.frontend_origin.split(",") if o.strip()]

    @property
    def portal_base_url(self) -> str:
        return self.frontend_origins[0] if self.frontend_origins else ""


settings = Settings()
