"""Konstruksi LangGraph StateGraph dengan dual interrupt (Gate 1 & Gate 2) dan conditional edge uncertainty."""


def build_agent_graph(checkpointer=None):
    """Placeholder pembangun graf agentic LangGraph untuk Sora (SoraGeo).

    Rencana node:
    - planner (Gemini Function Calling)
    - quant_ndvi_check (conditional edge uncertainty guardrail;
      jika ketidakpastian melebihi ambang, status -> rejected_uncertainty,
      penawaran diblokir, dan dibuat tiket field_verification)
    - optimize_allocation (OSRM + fallback)
    - approval_gate_1 (HITL interrupt #1; status -> waiting_gate_1)
    - await_buyer_reply (status -> waiting_buyer; resume via POST /api/webhooks/buyer-reply)
    - approval_gate_2 (HITL interrupt #2; status -> waiting_gate_2 -> completed/cancelled)
    """
    raise NotImplementedError("TODO: Build LangGraph StateGraph.")
