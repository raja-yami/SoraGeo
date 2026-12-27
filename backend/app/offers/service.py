"""Aturan penawaran dan balasan pembeli. Semua status disimpan di PostgreSQL."""

import secrets
from typing import Any
from uuid import UUID

from psycopg_pool import ConnectionPool

from app.errors import ApiError
from app.offers.schemas import (
    BuyerReplyRequest,
    OfferPublic,
    ReplyData,
    RunOfferItem,
    RunOffersResponse,
)

OFFER_WITH_ROUND = """
    SELECT o.*, r.closed_at, r.expires_at, r.expires_at <= now() AS is_expired
    FROM offers o JOIN offer_rounds r USING (run_id)
"""


def create_offers(
    pool: ConnectionPool,
    *,
    run_id: str,
    thread_id: str,
    allocations: list[dict[str, Any]],
    forecast: dict[str, Any],
    ttl_hours: int,
) -> list[dict[str, Any]]:
    """Simpan satu penawaran per pembeli, lalu kembalikan semua baris penawaran run ini.

    Aman dipanggil ulang: LangGraph mengulang node dari awal setelah crash, jadi
    penawaran yang sudah ada tidak dibuat dua kali dan tokennya tidak berubah.
    """
    if not allocations:
        raise ValueError("Tidak ada alokasi pembeli untuk ditawarkan.")

    with pool.connection() as conn, conn.transaction():
        conn.execute(
            """
            INSERT INTO offer_rounds (run_id, thread_id, expires_at)
            VALUES (%s, %s, now() + make_interval(hours => %s))
            ON CONFLICT (run_id) DO NOTHING
            """,
            (run_id, thread_id, ttl_hours),
        )
        for item in allocations:
            conn.execute(
                """
                INSERT INTO offers (token, run_id, buyer_id, buyer_name, commodity,
                                    harvest_date, offered_kg, offered_price_per_kg)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
                ON CONFLICT (run_id, buyer_id) DO NOTHING
                """,
                (
                    secrets.token_urlsafe(24),
                    run_id,
                    item["buyer_id"],
                    item["buyer_name"],
                    forecast.get("commodity", "bawang_merah"),
                    forecast.get("harvest_date"),
                    item["allocated_kg"],
                    item["offer_price_per_kg"],
                ),
            )
    return _offers_of_run(pool, run_id)


def mark_notified(pool: ConnectionPool, offer_ids: list[UUID]) -> None:
    with pool.connection() as conn:
        conn.execute("UPDATE offers SET notified_at = now() WHERE id = ANY(%s)", (offer_ids,))


def get_public_offer(pool: ConnectionPool, token: str) -> OfferPublic:
    with pool.connection() as conn:
        row = conn.execute(f"{OFFER_WITH_ROUND} WHERE o.token = %s", (token,)).fetchone()
    if row is None:
        raise _offer_not_found()
    return _to_public(row)


def record_reply(pool: ConnectionPool, request: BuyerReplyRequest) -> tuple[OfferPublic, UUID, bool]:
    """Simpan balasan. Mengembalikan (penawaran terbaru, run_id, apakah putaran tertutup)."""
    with pool.connection() as conn, conn.transaction():
        # Kunci putaran supaya dua balasan bersamaan diproses satu per satu. Tanpa ini,
        # keduanya bisa merasa sebagai balasan terakhir, atau tidak ada yang merasa begitu.
        round_row = conn.execute(
            """
            SELECT run_id FROM offer_rounds
            WHERE run_id = (SELECT run_id FROM offers WHERE token = %s)
            FOR UPDATE
            """,
            (request.offer_token,),
        ).fetchone()
        if round_row is None:
            raise _offer_not_found()

        run_id = round_row["run_id"]
        by_token = (f"{OFFER_WITH_ROUND} WHERE o.token = %s", (request.offer_token,))
        offer = conn.execute(*by_token).fetchone()
        kg, price = _agreed_terms(offer, request)

        if offer["reply_action"] is not None:
            same_reply = (
                offer["reply_action"] == request.action
                and float(offer["agreed_kg"]) == kg
                and offer["agreed_price_per_kg"] == price
            )
            if same_reply:  # Tombol tertekan dua kali atau browser mengirim ulang.
                return _to_public(offer), run_id, offer["closed_at"] is not None
            raise ApiError(
                409,
                "OFFER_ALREADY_REPLIED",
                "Penawaran ini sudah dijawab dan tidak bisa diubah. Hubungi koperasi bila ada koreksi.",
            )
        if offer["closed_at"] is not None:
            raise ApiError(409, "OFFER_CLOSED", "Koperasi sudah menutup penawaran ini.")
        if offer["is_expired"]:
            raise ApiError(410, "OFFER_EXPIRED", "Batas waktu menjawab penawaran ini sudah lewat.")

        conn.execute(
            """
            UPDATE offers
            SET reply_action = %s, agreed_kg = %s, agreed_price_per_kg = %s,
                buyer_note = %s, replied_at = now()
            WHERE token = %s
            """,
            (request.action, kg, price, (request.buyer_note or "").strip() or None, request.offer_token),
        )
        conn.execute(
            """
            UPDATE offer_rounds SET closed_at = now(), close_reason = 'all_replied'
            WHERE run_id = %s
              AND NOT EXISTS (SELECT 1 FROM offers WHERE run_id = %s AND reply_action IS NULL)
            """,
            (run_id, run_id),
        )
        updated = conn.execute(*by_token).fetchone()
    return _to_public(updated), run_id, updated["closed_at"] is not None


def close_round(pool: ConnectionPool, run_id: UUID) -> None:
    """Admin memilih lanjut tanpa menunggu pembeli yang belum membalas."""
    with pool.connection() as conn:
        found = conn.execute(
            """
            UPDATE offer_rounds
            SET closed_at = COALESCE(closed_at, now()), close_reason = COALESCE(close_reason, 'admin')
            WHERE run_id = %s RETURNING run_id
            """,
            (run_id,),
        ).fetchone()
    if found is None:
        raise _run_has_no_offers()


def is_round_closed(pool: ConnectionPool, run_id: str) -> bool:
    with pool.connection() as conn:
        row = conn.execute(
            "SELECT closed_at FROM offer_rounds WHERE run_id = %s", (run_id,)
        ).fetchone()
    return row is not None and row["closed_at"] is not None


def list_run_offers(pool: ConnectionPool, run_id: UUID) -> RunOffersResponse:
    """Daftar penawaran untuk dashboard admin, lengkap dengan tautan portal tiap pembeli."""
    with pool.connection() as conn:
        round_row = conn.execute(
            "SELECT resumed_at FROM offer_rounds WHERE run_id = %s", (run_id,)
        ).fetchone()
    if round_row is None:
        raise _run_has_no_offers()

    rows = _offers_of_run(pool, run_id)
    return RunOffersResponse(
        run_id=run_id,
        total_count=len(rows),
        replied_count=sum(row["reply_action"] is not None for row in rows),
        can_continue=round_row["resumed_at"] is None,
        offers=[
            RunOfferItem(
                buyer_id=row["buyer_id"],
                buyer_name=row["buyer_name"],
                offered_kg=row["offered_kg"],
                offered_price_per_kg=row["offered_price_per_kg"],
                portal_path=portal_path(row["token"]),
                notified=row["notified_at"] is not None,
                reply=_to_reply(row),
            )
            for row in rows
        ],
    )


def list_buyer_replies(pool: ConnectionPool, run_id: str) -> list[dict[str, Any]]:
    """Balasan yang sudah masuk dalam bentuk BuyerReplyItem, siap disimpan di AgentState."""
    replies = []
    for row in _offers_of_run(pool, run_id):
        reply = _to_reply(row)
        if reply is not None:
            replies.append(
                {
                    "buyer_id": str(row["buyer_id"]),
                    "buyer_name": row["buyer_name"],
                    **reply.model_dump(mode="json"),
                }
            )
    return replies


def portal_path(token: str) -> str:
    return f"/buyer-reply/{token}"


def _agreed_terms(offer: dict[str, Any], request: BuyerReplyRequest) -> tuple[float, int]:
    """Tentukan volume dan harga akhir. Angka dari pembeli hanya dipakai untuk counter."""
    # Kolomnya Decimal. Tanpa diubah ke float, 250.55 dari browser terbaca lebih besar dari 250.55.
    offered_kg = float(offer["offered_kg"])
    if request.action == "accept":
        return offered_kg, offer["offered_price_per_kg"]
    if request.action == "decline":
        return 0.0, 0
    # Sisa stok sudah ditawarkan ke pembeli lain, jadi permintaan tidak boleh melebihi jatah.
    if request.agreed_kg > offered_kg:
        raise ApiError(
            422,
            "QUANTITY_ABOVE_OFFER",
            f"Jumlah paling banyak {offered_kg:g} kg, sesuai penawaran.",
            {"max_kg": offered_kg},
        )
    return round(request.agreed_kg, 2), request.agreed_price_per_kg


def _offers_of_run(pool: ConnectionPool, run_id: str | UUID) -> list[dict[str, Any]]:
    with pool.connection() as conn:
        return conn.execute(
            "SELECT * FROM offers WHERE run_id = %s ORDER BY buyer_name", (run_id,)
        ).fetchall()


def _to_reply(row: dict[str, Any]) -> ReplyData | None:
    if row["reply_action"] is None:
        return None
    return ReplyData(
        action=row["reply_action"],
        agreed_kg=row["agreed_kg"],
        agreed_price_per_kg=row["agreed_price_per_kg"],
        buyer_note=row["buyer_note"],
        replied_at=row["replied_at"],
    )


def _to_public(row: dict[str, Any]) -> OfferPublic:
    if row["reply_action"] is not None:
        state = "replied"
    elif row["closed_at"] is not None:
        state = "closed"
    elif row["is_expired"]:
        state = "expired"
    else:
        state = "open"
    return OfferPublic(
        buyer_name=row["buyer_name"],
        commodity=row["commodity"],
        harvest_date=row["harvest_date"],
        offered_kg=row["offered_kg"],
        offered_price_per_kg=row["offered_price_per_kg"],
        expires_at=row["expires_at"],
        state=state,
        reply=_to_reply(row),
    )


def _offer_not_found() -> ApiError:
    return ApiError(404, "OFFER_NOT_FOUND", "Penawaran tidak ditemukan. Periksa lagi tautannya.")


def _run_has_no_offers() -> ApiError:
    return ApiError(404, "OFFERS_NOT_FOUND", "Belum ada penawaran yang dikirim untuk run ini.")
