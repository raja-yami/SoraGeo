"""Skema TypedDict AgentState yang dibagi antar node pada LangGraph."""

from typing import Any, Literal, TypedDict

AgentRunStatus = Literal[
    "running",
    "waiting_gate_1",
    "rejected_uncertainty",
    "waiting_buyer",
    "waiting_gate_2",
    "completed",
    "cancelled",
]


class AgentState(TypedDict, total=False):
    """State utama eksekusi agen Sora (SoraGeo) selaras dengan docs/api-contract.md."""

    run_id: str
    thread_id: str
    status: AgentRunStatus
    goal: str
    plot_codes: list[str]
    trace_logs: list[dict[str, Any]]
    forecast: dict[str, Any] | None
    allocations: list[dict[str, Any]]
    route_geojson: dict[str, Any] | None
    uncertainty_alert: dict[str, Any] | None
    gate_1_decision: dict[str, Any] | None
    buyer_replies: list[dict[str, Any]]
    gate_2_decision: dict[str, Any] | None
    final_order: dict[str, Any] | None
    # Internal graf, tidak dikirim ke frontend (lihat run_store.run_response).
    plan: dict[str, Any] | None
    plot: dict[str, Any] | None
    ndvi_series: list[dict[str, Any]]
    logistics: dict[str, Any] | None
    # Hasil Penilai_Waktu_Jual terakhir (SaleTiming.to_state), checked_at "draft" atau "gate_1".
    sale_window: dict[str, Any] | None
