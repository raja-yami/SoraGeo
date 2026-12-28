"""Kelayakan waktu jual: apakah tanggal perkiraan panen masih layak dicarikan pembeli.

Modul ini menjawab pertanyaan yang berbeda dari guardrail di ndvi_forecast.py.

- Ketidakpastian statistik (ndvi_forecast.py) mengukur lebar interval 95% tanggal panen. Petak
  dengan interval lebar ditahan karena perkiraannya belum bisa dipercaya.
- Kelayakan waktu jual (modul ini) membandingkan titik estimasi harvest_date dengan hari ini WIB.
  Perkiraan yang andal pun tidak layak ditawarkan bila tanggalnya sudah lewat.

    d = harvest_date - hari ini (hari kalender)
    d < 0          -> hold     tanggal perkiraan sudah lewat, cek lapangan dulu
    0 <= d < lead  -> warn     pembeli punya kurang dari lead hari untuk membalas
    d >= lead      -> proceed

Tanggal yang sudah lewat tidak berarti bawang sudah dipanen atau terjual, hanya statusnya belum
diketahui. Modul ini tidak membaca jam, database, atau jaringan. Hari ini dan lead diberikan
pemanggil, jadi hasilnya sama untuk masukan yang sama.
"""

import math
from dataclasses import dataclass
from datetime import date, datetime
from typing import Any, Literal

from app.clock import WIB

SaleAction = Literal["proceed", "warn", "hold"]
CheckPoint = Literal["draft", "gate_1"]
CHECK_POINTS = ("draft", "gate_1")


@dataclass(frozen=True)
class SaleTiming:
    today: date
    harvest_date: date
    days_to_harvest: int
    window_days: float
    lead_days: int
    action: SaleAction
    # True bila harvest_date ± window_days mencakup hari ini.
    window_includes_today: bool

    def to_state(self, checked_at: CheckPoint) -> dict[str, Any]:
        """Bentuk yang aman untuk checkpoint (tanggal sebagai string ISO)."""
        if checked_at not in CHECK_POINTS:
            raise ValueError(f"checked_at harus 'draft' atau 'gate_1', bukan {checked_at!r}")
        return {
            "checked_at": checked_at,
            "today": self.today.isoformat(),
            "harvest_date": self.harvest_date.isoformat(),
            "days_to_harvest": self.days_to_harvest,
            "window_days": self.window_days,
            "lead_days": self.lead_days,
            "action": self.action,
            "window_includes_today": self.window_includes_today,
        }


def wib_date(moment: datetime) -> date:
    """Tanggal WIB dari waktu berzona. ValueError untuk waktu tanpa zona."""
    if not isinstance(moment, datetime):
        raise ValueError(f"waktu harus datetime berzona, bukan {type(moment).__name__}")
    if moment.tzinfo is None or moment.utcoffset() is None:
        raise ValueError("waktu tidak memiliki zona waktu, jadi tanggal WIB-nya tidak bisa ditentukan")
    return moment.astimezone(WIB).date()


def _require_date(value: Any, name: str) -> date:
    # datetime adalah subclass date. Pemanggil harus memberi tanggal WIB yang sudah dikonversi.
    if isinstance(value, datetime) or not isinstance(value, date):
        raise ValueError(f"{name} harus date (bukan datetime), bukan {type(value).__name__}")
    return value


def assess_sale_timing(harvest_date: date, window_days: float, today: date, lead_days: int) -> SaleTiming:
    """d < 0 -> hold, 0 <= d < lead -> warn, d >= lead -> proceed.

    ValueError bila window_days negatif atau bukan bilangan hingga, atau lead_days < 1.
    """
    harvest_date = _require_date(harvest_date, "harvest_date")
    today = _require_date(today, "today")
    if isinstance(window_days, bool) or not isinstance(window_days, (int, float)):
        raise ValueError(f"window_days harus bilangan, bukan {type(window_days).__name__}")
    if not math.isfinite(window_days) or window_days < 0:
        raise ValueError(f"window_days harus bilangan hingga yang tidak negatif, bukan {window_days!r}")
    if isinstance(lead_days, bool) or not isinstance(lead_days, int):
        raise ValueError(f"lead_days harus bilangan bulat, bukan {type(lead_days).__name__}")
    if lead_days < 1:
        raise ValueError(f"lead_days paling sedikit 1, bukan {lead_days}")

    days = (harvest_date - today).days
    action: SaleAction = "hold" if days < 0 else "warn" if days < lead_days else "proceed"
    width = float(window_days)
    return SaleTiming(
        today=today,
        harvest_date=harvest_date,
        days_to_harvest=days,
        window_days=width,
        lead_days=lead_days,
        action=action,
        window_includes_today=days - width <= 0 <= days + width,
    )
