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
  PlotNdviResponse,
  PublicOffer,
  RunOffersResponse,
} from "../types/contract";

const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8000";

// Galat dari backend dengan pesan yang boleh ditampilkan ke pengguna.
// status 0 berarti permintaan tidak sampai atau jawabannya tidak diterima.
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

function post<T>(path: string, body?: unknown): Promise<T> {
  return request(path, {
    method: "POST",
    ...(body !== undefined && {
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  });
}

// run_id bisa datang dari alamat yang diketik sendiri (?run=…), jadi harus di-encode.
function runPath(runId: string, action = ""): string {
  return `/api/agent/runs/${encodeURIComponent(runId)}${action}`;
}

async function request<T>(
  path: string,
  init: RequestInit = { cache: "no-store" },
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, init);
  } catch {
    throw new ApiError(
      0,
      "NETWORK_ERROR",
      "Server tidak terjangkau. Periksa koneksi internet, lalu coba lagi.",
    );
  }

  if (response.ok) {
    return (await response.json()) as T;
  }
  const error = (await response
    .json()
    .catch(() => null)) as Partial<ApiErrorResponse> | null;
  throw new ApiError(
    response.status,
    error?.error_code ?? "UNKNOWN_ERROR",
    error?.message ?? "Server sedang bermasalah. Coba lagi beberapa saat lagi.",
  );
}

export function createRun(
  payload: CreateAgentRunRequest,
): Promise<AgentRunResponse> {
  return post("/api/agent/runs", payload);
}

export function getRun(runId: string, signal?: AbortSignal): Promise<AgentRunResponse> {
  return request(runPath(runId), { cache: "no-store", signal });
}

export function approveGate1(
  runId: string,
  payload: ApproveGate1Request,
): Promise<ApproveGate1Response> {
  return post(runPath(runId, "/approve-gate-1"), payload);
}

export function approveGate2(
  runId: string,
  payload: ApproveGate2Request,
): Promise<ApproveGate2Response> {
  return post(runPath(runId, "/approve-gate-2"), payload);
}

export function getPlots(): Promise<PlotFeatureCollection> {
  return request("/api/geo/plots");
}

export function getPlotNdvi(plotCode: string): Promise<PlotNdviResponse> {
  return request(`/api/geo/plots/${encodeURIComponent(plotCode)}/ndvi`);
}

export function getBuyers(
  params: GetBuyersParams = {},
): Promise<BuyerFeatureCollection> {
  const query = new URLSearchParams();
  if (params.radius_km !== undefined) {
    query.set("radius_km", String(params.radius_km));
  }
  if (params.buyer_type) {
    query.set("buyer_type", params.buyer_type);
  }
  return request(query.size > 0 ? `/api/geo/buyers?${query}` : "/api/geo/buyers");
}

export function getMarketPrices(
  commodity = "bawang_merah",
): Promise<MarketPriceResponse> {
  return request(
    `/api/geo/market-prices?commodity=${encodeURIComponent(commodity)}`,
  );
}

export function getOffer(token: string): Promise<PublicOffer> {
  return request(`/api/offers/${encodeURIComponent(token)}`, {
    cache: "no-store", signal: AbortSignal.timeout(8000),
  });
}

export function sendBuyerReply(
  payload: BuyerWebhookRequest,
): Promise<BuyerWebhookResponse> {
  return post("/api/webhooks/buyer-reply", payload);
}

export function getRunOffers(runId: string): Promise<RunOffersResponse> {
  return request(runPath(runId, "/offers"), {
    cache: "no-store", signal: AbortSignal.timeout(8000),
  });
}

export function continueToGate2(runId: string): Promise<RunOffersResponse> {
  return post(runPath(runId, "/continue"));
}
