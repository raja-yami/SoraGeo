// TypeScript interface kontrak API antara FastAPI dan Next.js.
// Diselaraskan dengan docs/api-contract.md (skema wire snake_case).

// Standar koordinat GeoJSON / MapLibre / PostGIS: [longitude, latitude] (WGS84 / EPSG:4326).
export type LonLat = [number, number];

export interface GeoJsonPolygon {
  type: "Polygon";
  coordinates: LonLat[][];
}

export interface GeoJsonPoint {
  type: "Point";
  coordinates: LonLat;
}

export interface GeoJsonLineString {
  type: "LineString";
  coordinates: LonLat[];
}

export type GeoJsonGeometry =
  | GeoJsonPolygon
  | GeoJsonPoint
  | GeoJsonLineString;

export interface GeoJsonFeature<
  G extends GeoJsonGeometry = GeoJsonGeometry,
  P = Record<string, unknown>,
> {
  type: "Feature";
  geometry: G;
  properties: P;
}

export interface GeoJsonFeatureCollection<
  G extends GeoJsonGeometry = GeoJsonGeometry,
  P = Record<string, unknown>,
> {
  type: "FeatureCollection";
  features: GeoJsonFeature<G, P>[];
}

// 1. Siklus Status Agent Run
export type RunStatus =
  | "running"
  | "waiting_gate_1"
  | "rejected_uncertainty"
  | "waiting_buyer"
  | "waiting_gate_2"
  | "completed"
  | "cancelled";

// 2. Geospatial & Reference Data (routes_geo.py)
export interface PlotProperties {
  id: string;
  code: string;
  name: string;
  village: string;
  district: string;
  commodity: string;
  area_ha: number;
  latest_ndvi: number;
  latest_obs_date: string;
  is_noisy_demo: boolean;
  // null bila interval tanggal panennya melebihi ambang.
  est_harvest_date: string | null;
}

export type NdviQuality = "good" | "cloudy";

export interface NdviObservation {
  date: string;
  ndvi: number;
  quality_flag: NdviQuality;
}

export interface PlotNdviResponse {
  plot_code: string;
  source: "simulasi" | "sentinel-2" | null;
  observations: NdviObservation[];
  curve: { date: string; ndvi: number }[];
  harvest_date: string | null;
  harvest_window_days: number | null;
  is_reliable: boolean;
}

export type PlotFeature = GeoJsonFeature<GeoJsonPolygon, PlotProperties>;
export type PlotFeatureCollection = GeoJsonFeatureCollection<
  GeoJsonPolygon,
  PlotProperties
>;

export type BuyerType = "warung" | "katering" | "restoran" | "pasar";

export interface BuyerProperties {
  id: string;
  osm_id: number | null;
  name: string;
  buyer_type: BuyerType;
  city: string;
  // Calon pembeli dari OpenStreetMap belum punya kebutuhan, harga, dan kontak.
  demand_kg_per_week: number | null;
  max_price_per_kg: number | null;
  contact_channel: string | null;
  contact_value: string | null;
}

export type BuyerFeature = GeoJsonFeature<GeoJsonPoint, BuyerProperties>;
export type BuyerFeatureCollection = GeoJsonFeatureCollection<
  GeoJsonPoint,
  BuyerProperties
>;

export interface GetBuyersParams {
  radius_km?: number;
  buyer_type?: BuyerType;
}

export interface MarketPriceRange {
  min: number;
  max: number;
}

export interface MarketPriceResponse {
  commodity: string;
  region: string;
  reference_price_per_kg: number;
  price_range: MarketPriceRange;
  source: string;
  recorded_at: string;
  is_fallback_cache: boolean;
}

// 3. Agentic Workflow & Dual HITL (routes_agent.py)
export interface CreateAgentRunRequest {
  request_id?: string;
  goal: string;
  plot_codes?: string[];
}

export type TraceLogStatus = "ok" | "warning" | "error";

export interface TraceLogItem {
  step: string;
  status: TraceLogStatus;
  timestamp: string;
  summary: string;
}

export interface ForecastData {
  plot_id: string;
  plot_code: string;
  plot_name: string;
  commodity: string;
  harvest_date: string;
  harvest_window_days: number;
  volume_kg: number;
  volume_ci_low_kg: number;
  volume_ci_high_kg: number;
  uncertainty_score: number;
  is_reliable: boolean;
}

export interface AllocationItem {
  buyer_id: string;
  buyer_name: string;
  buyer_type: BuyerType;
  allocated_kg: number;
  offer_price_per_kg: number;
  distance_km: number;
  est_logistics_cost: number;
  est_net_margin: number;
}

export interface RouteProperties {
  total_distance_km: number;
  est_duration_min: number;
  routing_source: string;
}

export type RouteGeoJson = GeoJsonFeatureCollection<
  GeoJsonLineString,
  RouteProperties
>;

export interface UncertaintyAlert {
  reason: string;
  action_required: string;
  ticket_code: string;
  checklist: string[];
}

export type BuyerReplyAction = "accept" | "counter" | "decline";

export interface BuyerReplyItem {
  buyer_id: string;
  buyer_name?: string;
  action: BuyerReplyAction;
  agreed_kg: number;
  agreed_price_per_kg: number;
  buyer_note?: string | null;
  replied_at?: string;
}

export interface FinalOrderItem {
  buyer_id: string;
  buyer_name: string;
  agreed_kg: number;
  agreed_price_per_kg: number;
}

export interface FinalOrder {
  order_code: string;
  locked_at: string;
  total_volume_kg: number;
  total_value_idr: number;
  items: FinalOrderItem[];
}

export interface AgentRunResponse {
  logistics_params?: {
    capacity_kg: number;
    handling_cost_per_kg: number;
    freight_cost_per_kg_km: number;
  };
  run_id: string;
  thread_id: string;
  status: RunStatus;
  goal: string;
  trace_logs: TraceLogItem[];
  forecast: ForecastData | null;
  allocations: AllocationItem[];
  route_geojson: RouteGeoJson | null;
  uncertainty_alert: UncertaintyAlert | null;
  buyer_replies: BuyerReplyItem[];
  final_order: FinalOrder | null;
}

export type Gate1Decision = "approve" | "reject";

export interface EditedAllocation {
  buyer_id: string;
  allocated_kg: number;
  offer_price_per_kg: number;
}

export interface ApproveGate1Request {
  decision: Gate1Decision;
  admin_note?: string;
  edited_allocations?: EditedAllocation[];
}

export interface OfferLink {
  buyer_id: string;
  buyer_name: string;
  portal_path: string;
}

export interface ApproveGate1Response {
  run_id: string;
  status: RunStatus;
  offers_dispatched: number;
  offers: OfferLink[];
  dispatched_at: string | null;
}

export type Gate2Decision = "confirm_order" | "cancel";

export interface ApproveGate2Request {
  decision: Gate2Decision;
  admin_note?: string;
  excluded_buyer_ids?: string[];
}

export interface ApproveGate2Response {
  run_id: string;
  status: RunStatus;
  final_order: FinalOrder | null;
}

// 4. Penawaran dan Balasan Pembeli (routes_offers.py, routes_webhook.py)
export interface OfferReply {
  action: BuyerReplyAction;
  agreed_kg: number;
  agreed_price_per_kg: number;
  buyer_note: string | null;
  replied_at: string;
}

export type OfferState = "open" | "replied" | "closed" | "expired";

export interface PublicOffer {
  buyer_name: string;
  commodity: string;
  harvest_date: string | null;
  offered_kg: number;
  offered_price_per_kg: number;
  expires_at: string;
  state: OfferState;
  reply: OfferReply | null;
}

export interface BuyerWebhookRequest {
  offer_token: string;
  action: BuyerReplyAction;
  agreed_kg?: number;
  agreed_price_per_kg?: number;
  buyer_note?: string;
}

export interface BuyerWebhookResponse {
  message: string;
  offer: PublicOffer;
}

export interface RunOffer extends OfferLink {
  offered_kg: number;
  offered_price_per_kg: number;
  notified: boolean;
  reply: OfferReply | null;
}

export interface RunOffersResponse {
  run_id: string;
  total_count: number;
  replied_count: number;
  can_continue: boolean;
  offers: RunOffer[];
}

// 5. Format Error Standar
export interface ApiErrorResponse {
  error_code: string;
  message: string;
  detail?: Record<string, unknown>;
}
