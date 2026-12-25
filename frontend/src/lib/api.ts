// Client fetch ke backend FastAPI sesuai kontrak JSON di docs/api-contract.md.
import type {
  AgentRunResponse,
  ApiErrorResponse,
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

export const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8000";

export class ApiRequestError extends Error {
  readonly status: number;
  readonly errorCode: string;
  readonly detail?: Record<string, unknown>;

  constructor(
    message: string,
    status: number,
    errorCode = "HTTP_ERROR",
    detail?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "ApiRequestError";
    this.status = status;
    this.errorCode = errorCode;
    this.detail = detail;
  }
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });

  if (!response.ok) {
    let parsedError: ApiErrorResponse | null = null;
    try {
      parsedError = (await response.json()) as ApiErrorResponse;
    } catch {
      parsedError = null;
    }

    throw new ApiRequestError(
      parsedError?.message ??
        `Permintaan ke ${path} gagal dengan status HTTP ${response.status}.`,
      response.status,
      parsedError?.error_code ?? `HTTP_${response.status}`,
      parsedError?.detail,
    );
  }

  return (await response.json()) as T;
}

export async function createRun(
  payload: CreateAgentRunRequest,
): Promise<AgentRunResponse> {
  return requestJson<AgentRunResponse>("/api/agent/runs", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function getRun(runId: string): Promise<AgentRunResponse> {
  return requestJson<AgentRunResponse>(
    `/api/agent/runs/${encodeURIComponent(runId)}`,
    {
      method: "GET",
      cache: "no-store",
    },
  );
}

export async function approveGate1(
  runId: string,
  payload: ApproveGate1Request,
): Promise<ApproveGate1Response> {
  return requestJson<ApproveGate1Response>(
    `/api/agent/runs/${encodeURIComponent(runId)}/approve-gate-1`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
  );
}

export async function approveGate2(
  runId: string,
  payload: ApproveGate2Request,
): Promise<ApproveGate2Response> {
  return requestJson<ApproveGate2Response>(
    `/api/agent/runs/${encodeURIComponent(runId)}/approve-gate-2`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
  );
}

export async function getPlots(): Promise<PlotFeatureCollection> {
  return requestJson<PlotFeatureCollection>("/api/geo/plots", {
    method: "GET",
  });
}

export async function getBuyers(
  params?: GetBuyersParams,
): Promise<BuyerFeatureCollection> {
  const search = new URLSearchParams();
  if (params?.radius_km !== undefined) {
    search.set("radius_km", String(params.radius_km));
  }
  if (params?.buyer_type) {
    search.set("buyer_type", params.buyer_type);
  }
  const suffix = search.size > 0 ? `?${search.toString()}` : "";
  return requestJson<BuyerFeatureCollection>(`/api/geo/buyers${suffix}`, {
    method: "GET",
  });
}

export async function getMarketPrices(
  commodity = "bawang_merah",
): Promise<MarketPriceResponse> {
  const search = new URLSearchParams({ commodity });
  return requestJson<MarketPriceResponse>(
    `/api/geo/market-prices?${search.toString()}`,
    {
      method: "GET",
    },
  );
}

export async function sendBuyerReply(
  payload: BuyerWebhookRequest,
): Promise<BuyerWebhookResponse> {
  return requestJson<BuyerWebhookResponse>("/api/webhooks/buyer-reply", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}
