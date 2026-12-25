"""Endpoint penawaran: dilihat pembeli lewat token, dipantau admin lewat run_id."""

from uuid import UUID

from fastapi import APIRouter, Request

from app.agent.buyer_flow import continue_run
from app.api.deps import get_pool
from app.errors import ApiError
from app.offers import service
from app.offers.schemas import OfferPublic, RunOffersResponse

router = APIRouter(prefix="/api", tags=["offers"])


@router.get("/offers/{token}")
def get_offer(token: str, request: Request) -> OfferPublic:
    return service.get_public_offer(get_pool(request), token)


@router.get("/agent/runs/{run_id}/offers")
def get_run_offers(run_id: UUID, request: Request) -> RunOffersResponse:
    return service.list_run_offers(get_pool(request), run_id)


@router.post("/agent/runs/{run_id}/continue")
def continue_to_gate_2(run_id: UUID, request: Request) -> RunOffersResponse:
    """Admin lanjut ke Gate 2 dengan balasan yang sudah ada."""
    pool = get_pool(request)
    graph = request.app.state.agent_graph
    if graph is None:
        raise ApiError(503, "AGENT_NOT_READY", "Agen belum aktif di server ini.")
    service.close_round(pool, run_id)
    if not continue_run(pool, graph, run_id):
        raise ApiError(
            409, "RUN_NOT_WAITING", "Agen masih mengirim penawaran. Coba lagi beberapa detik lagi."
        )
    return service.list_run_offers(pool, run_id)
