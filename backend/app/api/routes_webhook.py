"""Webhook balasan pembeli dari portal /buyer-reply/{token}."""

from fastapi import APIRouter, BackgroundTasks, Request

from app.agent.buyer_flow import continue_run_with_retry
from app.api.deps import get_pool
from app.offers import service
from app.offers.schemas import BuyerReplyRequest, BuyerReplyResponse

router = APIRouter(prefix="/api/webhooks", tags=["webhooks"])

MESSAGES = {
    "accept": "Penawaran diterima. Koperasi akan memeriksa pesanan sebelum dikunci.",
    "counter": "Tawaran terkirim. Koperasi akan memeriksanya.",
    "decline": "Penawaran ditolak. Terima kasih sudah memberi kabar.",
}


@router.post("/buyer-reply")
def buyer_reply_webhook(
    payload: BuyerReplyRequest, request: Request, background: BackgroundTasks
) -> BuyerReplyResponse:
    pool = get_pool(request)
    offer, run_id, round_closed = service.record_reply(pool, payload)

    graph = request.app.state.agent_graph
    if round_closed and graph is not None:
        # Balasan sudah tersimpan, jadi pembeli tidak perlu menunggu graf atau melihat galatnya.
        background.add_task(continue_run_with_retry, pool, graph, run_id)

    return BuyerReplyResponse(message=MESSAGES[payload.action], offer=offer)
