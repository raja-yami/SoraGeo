"""Router endpoint orkestrasi agen dan dual approval gate HITL."""

from fastapi import APIRouter

router = APIRouter(tags=["agent"])


@router.post("/runs")
def create_run() -> dict:
    """Placeholder untuk memulai eksekusi agen baru dari tujuan berbahasa natural."""
    raise NotImplementedError("TODO: Implement POST /runs.")


@router.get("/runs/{run_id}")
def get_run(run_id: str) -> dict:
    """Placeholder untuk mengambil status, trace log, dan state run tertentu."""
    raise NotImplementedError(f"TODO: Implement GET /runs/{run_id}.")


@router.post("/approve-gate-1")
def approve_gate_1() -> dict:
    """Placeholder untuk persetujuan/edit estimasi & alokasi sebelum kirim penawaran."""
    raise NotImplementedError("TODO: Implement POST /approve-gate-1.")


@router.post("/approve-gate-2")
def approve_gate_2() -> dict:
    """Placeholder untuk konfirmasi akhir penguncian pesanan."""
    raise NotImplementedError("TODO: Implement POST /approve-gate-2.")
