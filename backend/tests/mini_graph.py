"""Graf tiruan untuk menguji alur pembeli tanpa database petak, Gemini, atau OSRM.

Angka prediksi dan alokasi diambil dari fixtures/demo.json, bukan hasil perhitungan. Yang asli
hanya node dari BuyerFlow, dua gerbang interrupt(), dan checkpoint di PostgreSQL.
"""

import json
from datetime import datetime, timezone
from pathlib import Path

from langgraph.graph import END, START, StateGraph
from langgraph.types import interrupt

from app.agent.buyer_flow import BuyerFlow, order_items
from app.agent.state import AgentState

RM_SATE = "22222222-2222-4222-8222-222222222201"
KATERING = "22222222-2222-4222-8222-222222222202"
NOISY_PLOT = "BRB-BLK-11"
DEMO = json.loads((Path(__file__).parent / "fixtures" / "demo.json").read_text(encoding="utf-8"))


def _plan(state: AgentState) -> dict:
    scenario = DEMO["uncertain" if NOISY_PLOT in state.get("plot_codes", []) else "reliable"]
    now = datetime.now(timezone.utc).isoformat(timespec="seconds")
    return {
        **scenario,
        "status": "rejected_uncertainty" if scenario["uncertainty_alert"] else "waiting_gate_1",
        "trace_logs": [{**log, "timestamp": now} for log in scenario["trace_logs"]],
    }


def _gate_1(state: AgentState) -> dict:
    decision = interrupt({"type": "gate_1"})
    if decision["decision"] != "approve":
        return {"status": "cancelled"}
    edits = {item["buyer_id"]: item for item in decision.get("edited_allocations") or []}
    return {
        "status": "running",
        "allocations": [
            allocation
            for item in state["allocations"]
            if (allocation := {**item, **edits.get(item["buyer_id"], {})})["allocated_kg"] > 0
        ],
    }


def _gate_2(state: AgentState) -> dict:
    decision = interrupt({"type": "gate_2"})
    if decision["decision"] != "confirm_order":
        return {"status": "cancelled"}
    items = order_items(state["buyer_replies"], decision.get("excluded_buyer_ids"))
    return {
        "status": "completed",
        "final_order": {
            "order_code": f"ORD-UJI-{state['run_id'][:8]}",
            "locked_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "total_volume_kg": sum(i["agreed_kg"] for i in items),
            "total_value_idr": round(sum(i["agreed_kg"] * i["agreed_price_per_kg"] for i in items)),
            "items": items,
        },
    }


def build_mini_graph(buyer: BuyerFlow, checkpointer):
    builder = StateGraph(AgentState)
    builder.add_node("plan", _plan)
    builder.add_node("approval_gate_1", _gate_1)
    builder.add_node("dispatch_offers", buyer.dispatch_offers)
    builder.add_node("await_buyer_replies", buyer.await_buyer_replies)
    builder.add_node("approval_gate_2", _gate_2)

    builder.add_edge(START, "plan")
    builder.add_conditional_edges(
        "plan", lambda s: END if s["status"] == "rejected_uncertainty" else "approval_gate_1"
    )
    builder.add_conditional_edges(
        "approval_gate_1", lambda s: END if s["status"] == "cancelled" else "dispatch_offers"
    )
    builder.add_edge("dispatch_offers", "await_buyer_replies")
    builder.add_edge("await_buyer_replies", "approval_gate_2")
    builder.add_edge("approval_gate_2", END)
    return builder.compile(checkpointer=checkpointer)
