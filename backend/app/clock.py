"""Waktu lokal koperasi. WIB tidak memakai daylight saving, jadi offset tetap cukup."""

from datetime import datetime, timedelta, timezone

WIB = timezone(timedelta(hours=7), "WIB")


def now_wib() -> datetime:
    return datetime.now(WIB).replace(microsecond=0)
