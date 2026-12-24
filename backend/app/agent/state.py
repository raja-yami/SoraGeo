"""Skema TypedDict AgentState yang dibagi antar node pada LangGraph."""

from typing import Any, TypedDict


class AgentState(TypedDict, total=False):
    """Placeholder state utama eksekusi agen AgroMatch."""

    run_id: str
    goal: str
    status: str
    trace_logs: list[dict[str, Any]]
    uncertainty_flagged: bool
    allocations: list[dict[str, Any]]
    gate_1_decision: dict[str, Any]
    buyer_reply: dict[str, Any]
    gate_2_decision: dict[str, Any]
