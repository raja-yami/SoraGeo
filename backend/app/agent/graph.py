"""Konstruksi LangGraph StateGraph dengan dual interrupt (Gate 1 & Gate 2) dan conditional edge uncertainty."""


def build_agent_graph(checkpointer=None):
    """Placeholder pembangun graf agentic LangGraph.

    Rencana node:
    - planner (Gemini Function Calling)
    - quant_ndvi_check (conditional edge uncertainty guardrail)
    - optimize_allocation (OSRM + fallback)
    - approval_gate_1 (HITL interrupt #1)
    - await_buyer_reply (resume via webhook)
    - approval_gate_2 (HITL interrupt #2)
    """
    raise NotImplementedError("TODO: Build LangGraph StateGraph.")
