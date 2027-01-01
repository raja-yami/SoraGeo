import type {
  AgentRunResponse,
  ApproveGate1Response,
  ApproveGate2Response,
  RunStatus,
  FinalOrder,
} from "../types/contract";

export type Receipt = ApproveGate1Response | ApproveGate2Response;
export type Recovery = {
  gate: RunStatus;
  result: "accepted" | "unknown" | "conflict" | "replies_closed";
  receipt?: Receipt;
};

// Date.parse menormalkan 30 Februari. Cocokkan kembali tanggal kalender dari server.
export function validHarvestDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000-")) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

export function validOrder(order: FinalOrder | null): order is FinalOrder {
  return typeof order?.order_code === "string" && !!order.order_code.trim() && Number.isFinite(Date.parse(order.locked_at)) &&
    Number.isFinite(order.total_volume_kg) && Number.isFinite(order.total_value_idr) &&
    Array.isArray(order.items) && order.items.length > 0 &&
    order.items.every(item => !!item?.buyer_id && !!item.buyer_name &&
      Number.isFinite(item.agreed_kg) && item.agreed_kg > 0 &&
      Number.isFinite(item.agreed_price_per_kg) && item.agreed_price_per_kg > 0);
}

export function usableRun(run: AgentRunResponse): boolean {
  switch (run.status) {
    case "completed": return validOrder(run.final_order);
    case "rejected_uncertainty": return Array.isArray(run.uncertainty_alert?.checklist);
    case "waiting_gate_1":
    case "waiting_gate_2":
      return Array.isArray(run.allocations) &&
        run.allocations.every(item => !!item?.buyer_id && Number.isFinite(item.allocated_kg) &&
          Number.isFinite(item.offer_price_per_kg) && Number.isFinite(item.distance_km) &&
          Number.isFinite(item.est_logistics_cost) &&
          ["pasar", "restoran", "katering", "warung"].includes(item.buyer_type)) &&
        (run.status !== "waiting_gate_2" || (run.allocations.length > 0 &&
          Array.isArray(run.buyer_replies) && run.buyer_replies.every(reply =>
            !!reply?.buyer_id && run.allocations.some(item => item.buyer_id === reply.buyer_id) &&
            (reply.action === "decline" || (["accept", "counter"].includes(reply.action) &&
              Number.isFinite(reply.agreed_kg) && Number.isFinite(reply.agreed_price_per_kg))))));
    case "running":
    case "waiting_buyer":
    case "cancelled": return true;
    default: return false;
  }
}

const stages = ["running", "waiting_gate_1", "waiting_buyer", "waiting_gate_2"];
export function canRestore(saved: string | null, status: RunStatus) {
  if (!stages.includes(status) && !["cancelled", "completed", "rejected_uncertainty"].includes(status)) {
    return false;
  }
  if (!saved) return true;
  const pending = saved.startsWith("pending:");
  const last = pending ? saved.slice(8) : saved;
  const index = stages.indexOf(last);
  if (index < 0) return status === last;
  const next = stages.indexOf(status);
  return next < 0 || (pending ? next > index : next >= index);
}

// Respons POST berasal dari checkpoint. Salinan GET bisa tertinggal.
export function resolveDecision(
  previous: AgentRunResponse,
  pending: Recovery,
  latest?: AgentRunResponse,
): AgentRunResponse | null {
  const receipt = pending.receipt;
  const status = receipt?.status;
  if (receipt && receipt.run_id !== previous.run_id) return null;
  if (latest?.run_id === previous.run_id) {
    const next = latest.status;
    const terminal = next === "cancelled" ||
      (next === "completed" && validOrder(latest.final_order)) ||
      (next === "rejected_uncertainty" && latest.uncertainty_alert != null);
    const advanced =
      (pending.gate === "waiting_buyer" && next === "waiting_gate_2") ||
      (pending.gate === "waiting_gate_1" &&
        (next === "waiting_gate_2" ||
          (next === "waiting_buyer" && status !== "waiting_gate_2")));
    const fixed = status === "completed" || status === "cancelled" ||
      status === "rejected_uncertainty";
    if ((!fixed || next === status) && (terminal || advanced)) {
      if (next === "completed" && receipt && "final_order" in receipt && validOrder(receipt.final_order)) {
        return { ...latest, final_order: receipt.final_order };
      }
      return latest;
    }
  }
  if (status === "cancelled") return { ...previous, status, final_order: null };
  if (status === "completed" && receipt && "final_order" in receipt && validOrder(receipt.final_order)) {
    return { ...previous, status, final_order: receipt.final_order };
  }
  return null;
}
