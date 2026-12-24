// Client fetch ke backend FastAPI sesuai kontrak JSON di docs/api-contract.md.
import type {
  AgentRunResponse,
  ApproveGate1Request,
  ApproveGate1Response,
  ApproveGate2Request,
  ApproveGate2Response,
  BuyerFeatureCollection,
  BuyerWebhookRequest,
  BuyerWebhookResponse,
  CreateAgentRunRequest,
  GetBuyersParams,
  MarketPriceResponse,
  PlotFeatureCollection,
} from "../types/contract";

const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8000";

export async function createRun(
  _payload: CreateAgentRunRequest,
): Promise<AgentRunResponse> {
  throw new Error(`TODO: Implement POST ${API_BASE_URL}/api/agent/runs`);
}

export async function getRun(_runId: string): Promise<AgentRunResponse> {
  throw new Error(
    `TODO: Implement GET ${API_BASE_URL}/api/agent/runs/${_runId}`,
  );
}

export async function approveGate1(
  _runId: string,
  _payload: ApproveGate1Request,
): Promise<ApproveGate1Response> {
  throw new Error(
    `TODO: Implement POST ${API_BASE_URL}/api/agent/runs/${_runId}/approve-gate-1`,
  );
}

export async function approveGate2(
  _runId: string,
  _payload: ApproveGate2Request,
): Promise<ApproveGate2Response> {
  throw new Error(
    `TODO: Implement POST ${API_BASE_URL}/api/agent/runs/${_runId}/approve-gate-2`,
  );
}

export async function getPlots(): Promise<PlotFeatureCollection> {
  throw new Error(`TODO: Implement GET ${API_BASE_URL}/api/geo/plots`);
}

export async function getBuyers(
  _params?: GetBuyersParams,
): Promise<BuyerFeatureCollection> {
  throw new Error(`TODO: Implement GET ${API_BASE_URL}/api/geo/buyers`);
}

export async function getMarketPrices(
  _commodity = "bawang_merah",
): Promise<MarketPriceResponse> {
  throw new Error(`TODO: Implement GET ${API_BASE_URL}/api/geo/market-prices`);
}

export async function sendBuyerReply(
  _payload: BuyerWebhookRequest,
): Promise<BuyerWebhookResponse> {
  throw new Error(
    `TODO: Implement POST ${API_BASE_URL}/api/webhooks/buyer-reply`,
  );
}
