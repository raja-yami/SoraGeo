"""Router webhook untuk menerima respon penawaran dari portal pembeli."""

from fastapi import APIRouter

router = APIRouter(prefix="/api/webhooks", tags=["webhooks"])


@router.post("/buyer-reply")
def buyer_reply_webhook() -> dict:
    """Placeholder penerima webhook balasan pembeli untuk melanjutkan state LangGraph."""
    raise NotImplementedError("TODO: Implement POST /api/webhooks/buyer-reply.")
