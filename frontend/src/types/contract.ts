// TypeScript interface kontrak API antara FastAPI dan Next.js.
// TODO: Lengkapi field sesuai finalisasi docs/api-contract.md.

export interface Plot {
  id: string;
  name: string;
  commodity: string;
}

export interface Buyer {
  id: string;
  name: string;
  category: string;
}

export interface MarketPrice {
  commodity: string;
  pricePerKg: number;
  recordedAt: string;
}

export interface TraceLogEntry {
  step: string;
  message: string;
  timestamp: string;
}

export interface AgentRun {
  runId: string;
  goal: string;
  status: string;
  traceLogs: TraceLogEntry[];
}

export interface ApprovalGate1Payload {
  runId: string;
  approved: boolean;
}

export interface ApprovalGate2Payload {
  runId: string;
  approved: boolean;
}

export interface BuyerReplyPayload {
  runId: string;
  buyerId: string;
  accepted: boolean;
}
