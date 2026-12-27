"""Notifikasi penawaran lewat Telegram.

Semua pesan dikirim ke satu chat demo milik tim (TELEGRAM_DEMO_CHAT_ID), bukan ke kontak
di tabel buyers. Lokasi pembeli berasal dari OpenStreetMap, jadi mengirim ke kontak asli
berarti menghubungi usaha sungguhan yang tidak pernah mendaftar.
"""

import logging
from typing import Any

import httpx

logger = logging.getLogger(__name__)
# Log INFO httpx memuat URL lengkap, termasuk token bot.
logging.getLogger("httpx").setLevel(logging.WARNING)


class TelegramNotifier:
    def __init__(
        self, bot_token: str, chat_id: str, portal_base_url: str, transport: httpx.BaseTransport | None = None
    ) -> None:
        self._bot_token = bot_token
        self._chat_id = chat_id
        self._portal_base_url = portal_base_url
        # retries hanya berlaku untuk koneksi yang gagal tersambung, jadi pesan tidak terkirim dua kali.
        self._client = httpx.Client(transport=transport or httpx.HTTPTransport(retries=2), timeout=5)

    @property
    def enabled(self) -> bool:
        return bool(self._bot_token and self._chat_id)

    def send_offer(self, offer: dict[str, Any], path: str) -> bool:
        """Kirim satu penawaran. Kegagalan tidak menghentikan alur: tautan tetap ada di dashboard."""
        if not self.enabled:
            return False
        try:
            response = self._client.post(
                f"https://api.telegram.org/bot{self._bot_token}/sendMessage",
                json={"chat_id": self._chat_id, "text": self._message(offer, path)},
            )
        except httpx.HTTPError as exc:
            # Jangan catat isi exception: pesannya bisa memuat URL beserta token bot.
            logger.warning("Telegram tidak terjangkau (%s).", type(exc).__name__)
            return False
        if response.status_code != 200:
            logger.warning("Telegram menolak pesan (HTTP %s).", response.status_code)
            return False
        return True

    def _message(self, offer: dict[str, Any], path: str) -> str:
        price = f"{offer['offered_price_per_kg']:,}".replace(",", ".")
        lines = [
            f"Penawaran {offer['commodity'].replace('_', ' ')} untuk {offer['buyer_name']}",
            f"{float(offer['offered_kg']):g} kg, Rp{price} per kg",
        ]
        if offer["harvest_date"]:
            lines.append(f"Perkiraan panen {offer['harvest_date']:%d-%m-%Y}")
        lines += ["", f"Jawab di sini: {self._portal_base_url}{path}", "", "Pesan simulasi Tech League 2026."]
        return "\n".join(lines)
