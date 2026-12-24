"""Router endpoint orkestrasi agen dan dual approval gate HITL."""

from fastapi import APIRouter

router = APIRouter(prefix="/api/agent", tags=["agent"])


@router.post("/runs")
def create_run() -> dict:
    """Placeholder untuk memulai eksekusi agen baru dari tujuan berbahasa natural."""
    raise NotImplementedError("TODO: Implement POST /api/agent/runs.")


@router.get("/runs/{run_id}")
def get_run(run_id: str) -> dict:
    """Placeholder untuk mengambil status, trace log, dan state run tertentu."""
    raise NotImplementedError(f"TODO: Implement GET /api/agent/runs/{run_id}.")


@router.post("/runs/{run_id}/approve-gate-1")
def approve_gate_1(run_id: str) -> dict:
    """Placeholder untuk persetujuan/edit estimasi & alokasi sebelum kirim penawaran."""
    raise NotImplementedError(
        f"TODO: Implement POST /api/agent/runs/{run_id}/approve-gate-1."
    )


@router.post("/runs/{run_id}/approve-gate-2")
def approve_gate_2(run_id: str) -> dict:
    """Placeholder untuk konfirmasi akhir penguncian pesanan."""
    raise NotImplementedError(
        f"TODO: Implement POST /api/agent/runs/{run_id}/approve-gate-2."
    )
