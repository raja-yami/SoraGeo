"""Bagian graf antara Gate 1 dan Gate 2: kirim penawaran, tunggu balasan, lanjutkan.

Cara pakai di graph.py (P1):

    buyer = BuyerFlow(pool, notifier, ttl_hours=settings.offer_ttl_hours)
    builder.add_node("dispatch_offers", buyer.dispatch_offers)
    builder.add_node("await_buyer_replies", buyer.await_buyer_replies)
    builder.add_edge("dispatch_offers", "await_buyer_replies")
    builder.add_edge("await_buyer_replies", "approval_gate_2")

dispatch_offers hanya boleh dicapai dari cabang "approve" Gate 1 dan tidak didaftarkan
sebagai tool Gemini, supaya model tidak bisa mengirim penawaran sendiri.
"""

import logging
from concurrent.futures import ThreadPoolExecutor
import threading
import time
from datetime import datetime, timezone
from typing import Any
from uuid import UUID

from langgraph.types import Command, interrupt
from psycopg_pool import ConnectionPool

from app.agent.state import AgentState
from app.offers import service
from app.offers.notifier import TelegramNotifier

logger = logging.getLogger(__name__)

WAIT_FOR_BUYERS = "wait_for_buyers"
PARALLEL_SENDS = 8
RETRY_DELAYS_SECONDS = (0.5, 1, 2, 4, 8)

# continue_run memegang satu koneksi sementara graf meminjam koneksi lain dari pool yang sama.
# Kalau sepuluh pemanggil melakukannya bersamaan, pool habis dan semuanya saling menunggu.
_resume_lock = threading.Lock()


class BuyerFlow:
    def __init__(self, pool: ConnectionPool, notifier: TelegramNotifier, ttl_hours: int) -> None:
        self._pool = pool
        self._notifier = notifier
        self._ttl_hours = ttl_hours

    def dispatch_offers(self, state: AgentState) -> dict[str, Any]:
        """Node: simpan penawaran yang sudah disetujui admin, lalu beri tahu pembeli.

        Kalau server mati tepat setelah pesan terkirim, pembeli bisa menerima pesan yang sama
        dua kali. Itu lebih aman daripada pesan yang tercatat terkirim padahal tidak.
        """
        offers = service.create_offers(
            self._pool,
            run_id=state["run_id"],
            thread_id=state["thread_id"],
            allocations=state["allocations"],
            forecast=state["forecast"],
            ttl_hours=self._ttl_hours,
        )
        # Dikirim bersamaan, karena pengurus menunggu sampai semua pesan selesai.
        pending = [offer for offer in offers if offer["notified_at"] is None]
        with ThreadPoolExecutor(PARALLEL_SENDS) as executor:
            sent = executor.map(self._notify, pending)
            service.mark_notified(self._pool, [offer["id"] for offer, ok in zip(pending, sent) if ok])

        return {
            "status": "waiting_buyer",
            "trace_logs": _with_log(
                state, "dispatch_offers_gate_1", f"Penawaran dibuat untuk {len(offers)} pembeli."
            ),
        }

    def _notify(self, offer: dict[str, Any]) -> bool:
        return self._notifier.send_offer(offer, service.portal_path(offer["token"]))

    def await_buyer_replies(self, state: AgentState) -> dict[str, Any]:
        """Node: jeda sampai putaran ditutup. Ini jeda menunggu, bukan gerbang persetujuan.

        Balasan selalu dibaca dari database, bukan dari nilai resume, supaya yang sampai
        ke Gate 2 pasti sama dengan yang disimpan webhook.
        """
        if not service.is_round_closed(self._pool, state["run_id"]):
            interrupt({"type": WAIT_FOR_BUYERS})

        replies = service.list_buyer_replies(self._pool, state["run_id"])
        interested = sum(reply["action"] != "decline" for reply in replies)
        return {
            "status": "waiting_gate_2",
            "buyer_replies": replies,
            "trace_logs": _with_log(
                state,
                "process_buyer_replies",
                f"{len(replies)} dari {len(state['allocations'])} pembeli membalas, {interested} berminat. "
                "Menunggu persetujuan Gate 2.",
            ),
        }


def continue_run(pool: ConnectionPool, graph: Any, run_id: UUID) -> bool:
    """Lanjutkan graf ke Gate 2 setelah putaran ditutup. Aman dipanggil berkali-kali.

    Mengembalikan True bila graf sudah melewati tahap menunggu pembeli.
    """
    with _resume_lock, pool.connection() as conn, conn.transaction():
        # Kunci ini mencegah proses server lain melanjutkan run yang sama. Baris offer_rounds
        # sengaja tidak dikunci, supaya balasan telat tidak ikut menunggu sambil menahan koneksi.
        conn.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))", (str(run_id),))
        row = conn.execute(
            "SELECT thread_id, closed_at, resumed_at FROM offer_rounds WHERE run_id = %s",
            (run_id,),
        ).fetchone()
        if row is None or row["closed_at"] is None:
            return False
        if row["resumed_at"] is not None:
            return True
        if not _resume_if_waiting(graph, row["thread_id"]):
            return False
        conn.execute("UPDATE offer_rounds SET resumed_at = now() WHERE run_id = %s", (run_id,))
    return True


def continue_run_with_retry(pool: ConnectionPool, graph: Any, run_id: UUID) -> None:
    """Tugas latar setelah balasan terakhir masuk.

    Perlu dicoba ulang karena balasan bisa datang sebelum graf selesai menyimpan titik tunggunya,
    atau saat koneksi database sedang putus. Kalau tetap gagal, admin masih bisa melanjutkan
    lewat POST /runs/{run_id}/continue.
    """
    for delay in (0, *RETRY_DELAYS_SECONDS):
        time.sleep(delay)
        try:
            if continue_run(pool, graph, run_id):
                return
        except Exception:
            logger.exception("Gagal melanjutkan run %s ke Gate 2.", run_id)
    logger.error("Run %s belum lanjut ke Gate 2 setelah beberapa percobaan.", run_id)


def _resume_if_waiting(graph: Any, thread_id: str) -> bool:
    config = {"configurable": {"thread_id": thread_id}}
    snapshot = graph.get_state(config)
    pending = [item for task in snapshot.tasks for item in task.interrupts]
    waiting = [i for i in pending if isinstance(i.value, dict) and i.value.get("type") == WAIT_FOR_BUYERS]
    if waiting:
        # Resume memakai id interrupt, bukan nilai polos. Nilai polos masuk ke interrupt()
        # mana pun yang sedang menunggu. Kalau run ternyata sudah pindah ke Gate 2, balasan
        # pembeli akan terbaca sebagai keputusan admin.
        graph.invoke(Command(resume={waiting[0].id: "round_closed"}), config)
        return True
    # Sudah di Gate 2 atau selesai: tidak ada yang perlu dilanjutkan. Kalau tidak ada
    # interrupt tetapi masih ada node berikutnya, graf belum sampai ke titik tunggu.
    return bool(pending) or not snapshot.next


def order_items(
    replies: list[dict[str, Any]], excluded_buyer_ids: list[str] | None = None
) -> list[dict[str, Any]]:
    """Isi pesanan untuk Gate 2: pembeli yang menolak atau dikeluarkan admin tidak ikut."""
    excluded = set(excluded_buyer_ids or [])
    return [
        {key: reply[key] for key in ("buyer_id", "buyer_name", "agreed_kg", "agreed_price_per_kg")}
        for reply in replies
        if reply["action"] != "decline" and reply["buyer_id"] not in excluded
    ]


def _with_log(state: AgentState, step: str, summary: str) -> list[dict[str, Any]]:
    entry = {
        "step": step,
        "status": "ok",
        "timestamp": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "summary": summary,
    }
    return [*state.get("trace_logs", []), entry]
