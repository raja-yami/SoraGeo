"""Telegram: kegagalan tidak boleh menghentikan alur atau membocorkan token bot."""

import logging
from datetime import date
from decimal import Decimal

import httpx

from app.offers.notifier import TelegramNotifier

OFFER = {
    "buyer_name": "Katering Bahari",
    "commodity": "bawang_merah",
    "harvest_date": date(2026, 12, 29),
    "offered_kg": Decimal("500.00"),
    "offered_price_per_kg": 34000,
    "contact_value": "pengadaan@usaha-asli.example",
}


def notifier() -> TelegramNotifier:
    return TelegramNotifier("RAHASIA", "123", "https://sora.example")


def test_message_goes_to_demo_chat(monkeypatch):
    sent = {}

    def fake_post(url, json, timeout):
        sent.update(json)
        return httpx.Response(200)

    monkeypatch.setattr(httpx, "post", fake_post)
    assert notifier().send_offer(OFFER, "/buyer-reply/abc") is True
    assert sent["chat_id"] == "123"
    assert "500 kg, Rp34.000 per kg" in sent["text"]
    assert "https://sora.example/buyer-reply/abc" in sent["text"]
    assert "usaha-asli" not in sent["text"]


def test_failure_is_quiet_and_does_not_log_token(monkeypatch, caplog):
    caplog.set_level(logging.DEBUG)

    def timeout(url, **_):
        raise httpx.ConnectTimeout(f"gagal menghubungi {url}")

    monkeypatch.setattr(httpx, "post", timeout)
    assert notifier().send_offer(OFFER, "/buyer-reply/abc") is False
    monkeypatch.setattr(httpx, "post", lambda url, **_: httpx.Response(401))
    assert notifier().send_offer(OFFER, "/buyer-reply/abc") is False
    assert "RAHASIA" not in caplog.text


def test_disabled_without_token():
    assert TelegramNotifier("", "", "").send_offer(OFFER, "/x") is False
