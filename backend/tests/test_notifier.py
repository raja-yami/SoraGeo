"""Telegram: kegagalan tidak boleh menghentikan alur atau membocorkan token bot."""

import json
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


def notifier(handler) -> TelegramNotifier:
    return TelegramNotifier("RAHASIA", "123", "https://sora.example", transport=httpx.MockTransport(handler))


def test_message_goes_to_demo_chat():
    sent = {}

    def answer(request):
        sent.update(json.loads(request.content))
        return httpx.Response(200)

    assert notifier(answer).send_offer(OFFER, "/buyer-reply/abc") is True
    assert sent["chat_id"] == "123"
    assert "500 kg, Rp34.000 per kg" in sent["text"]
    assert "https://sora.example/buyer-reply/abc" in sent["text"]
    assert "usaha-asli" not in sent["text"]


def test_failure_is_quiet_and_does_not_log_token(caplog):
    caplog.set_level(logging.DEBUG)

    def timeout(request):
        raise httpx.ConnectTimeout(f"gagal menghubungi {request.url}")

    assert notifier(timeout).send_offer(OFFER, "/buyer-reply/abc") is False
    assert notifier(lambda _: httpx.Response(401)).send_offer(OFFER, "/buyer-reply/abc") is False
    assert "RAHASIA" not in caplog.text


def test_disabled_without_token():
    assert TelegramNotifier("", "", "").send_offer(OFFER, "/x") is False
