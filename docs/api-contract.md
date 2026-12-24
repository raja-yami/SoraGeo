# Kontrak API (FastAPI <-> Next.js)

Dokumen ini menjadi acuan tunggal format JSON antara backend FastAPI dan frontend Next.js.

> **Status:** Kerangka awal (placeholder). Skema payload final diselaraskan dengan `frontend/src/types/contract.ts`.

## Daftar Endpoint

### Agent Orchestration (`routes_agent.py`)
- `POST /runs` — Memulai eksekusi agen dari tujuan berbahasa natural.
  - Request: `{ /* TODO: goal, filters */ }`
  - Response: `{ /* TODO: run_id, status, trace_logs */ }`
- `GET /runs/{id}` — Mengambil status terbaru, log penalaran, dan state HITL suatu run.
  - Response: `{ /* TODO: AgentRun */ }`
- `POST /approve-gate-1` — Menyetujui/mengedit estimasi panen & alokasi sebelum penawaran dikirim.
  - Request: `{ /* TODO: run_id, decision, edits */ }`
  - Response: `{ /* TODO: status, updated_state */ }`
- `POST /approve-gate-2` — Konfirmasi akhir penguncian pesanan setelah respon pembeli diterima.
  - Request: `{ /* TODO: run_id, decision, notes */ }`
  - Response: `{ /* TODO: status, locked_orders */ }`

### Geospatial & Market Data (`routes_geo.py`)
- `GET /plots` — Daftar poligon petak koperasi dan ringkasan kondisi NDVI (GeoJSON/JSON).
- `GET /buyers` — Daftar titik lokasi pembeli potensial.
- `GET /market-prices` — Referensi harga pasar terbaru untuk komoditas.

### Webhooks (`routes_webhook.py`)
- `POST /webhooks/buyer-reply` — Menerima respon konfirmasi/nego dari portal pembeli (`/buyer-reply/[runId]`).
  - Request: `{ /* TODO: run_id, buyer_id, reply_status, accepted_qty_kg, offered_price */ }`
  - Response: `{ /* TODO: acknowledged, next_gate */ }`
