// Client fetch ke backend FastAPI sesuai kontrak JSON di docs/api-contract.md.
import type {
  AgentRun,
  ApprovalGate1Payload,
  ApprovalGate2Payload,
  Buyer,
  BuyerReplyPayload,
  MarketPrice,
  Plot,
} from "../types/contract";

const API_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8000";

export async function createRun(_goal: string): Promise<AgentRun> {
  throw new Error(`TODO: Implement POST ${API_BASE_URL}/runs`);
}

export async function getRun(_runId: string): Promise<AgentRun> {
  throw new Error(`TODO: Implement GET ${API_BASE_URL}/runs/{id}`);
}

export async function approveGate1(_payload: ApprovalGate1Payload): Promise<AgentRun> {
  throw new Error(`TODO: Implement POST ${API_BASE_URL}/approve-gate-1`);
}

export async function approveGate2(_payload: ApprovalGate2Payload): Promise<AgentRun> {
  throw new Error(`TODO: Implement POST ${API_BASE_URL}/approve-gate-2`);
}

export async function getPlots(): Promise<Plot[]> {
  throw new Error(`TODO: Implement GET ${API_BASE_URL}/plots`);
}

export async function getBuyers(): Promise<Buyer[]> {
  throw new Error(`TODO: Implement GET ${API_BASE_URL}/buyers`);
}

export async function getMarketPrices(): Promise<MarketPrice[]> {
  throw new Error(`TODO: Implement GET ${API_BASE_URL}/market-prices`);
}

export async function sendBuyerReply(_payload: BuyerReplyPayload): Promise<void> {
  throw new Error(`TODO: Implement POST ${API_BASE_URL}/webhooks/buyer-reply`);
}
