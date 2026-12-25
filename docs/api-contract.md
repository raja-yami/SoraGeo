# API Contract — Sora (SoraGeo)

Dokumen ini menjadi kesepakatan tunggal antara **Backend (FastAPI + LangGraph)** dan **Frontend (Next.js + MapLibre)**. Selama pengembangan paralel, frontend wajib menggunakan skema ini di `frontend/src/types/contract.ts` dan `frontend/src/lib/mockData.ts`.

- **Base URL (Lokal):** `http://localhost:8000`
- **Format:** `application/json`
- **Standar Koordinat GeoJSON / MapLibre / PostGIS:** `[longitude, latitude]` (WGS84 / EPSG:4326).
- **Wilayah Pilot:** Kabupaten Brebes (Klaster Wanasari & Bulakamba — Klampok, Sawojajar, Sidamulya; pusat `[108.995, -6.885]`).
- **Komoditas Default:** `bawang_merah` (*Allium cepa* var. *ascalonicum*).

---

## 1. Siklus Status Agent Run (`status`)

| Status | Makna | Aksi Berikutnya di UI |
| :--- | :--- | :--- |
| `running` | Agen sedang memanggil tool & menghitung | Tampilkan spinner & polling `GET /api/agent/runs/{run_id}` |
| `waiting_gate_1` | Agen berhenti di `interrupt()` Gate 1 | Buka panel **ApprovalGate1** (review/edit alokasi & harga) |
| `rejected_uncertainty` | Interval ketidakpastian panen terlalu lebar | Tampilkan peringatan guardrail & tiket verifikasi lapangan |
| `waiting_buyer` | Penawaran sudah dikirim via webhook/email | Tampilkan link/status tunggu balasan di `/buyer-reply/{run_id}` |
| `waiting_gate_2` | Balasan pembeli masuk, draf pesanan siap | Buka panel **ApprovalGate2** (konfirmasi penguncian pesanan) |
| `completed` | Pesanan dikunci final | Tampilkan ringkasan pesanan & kode `order_code` |
| `cancelled` | Dibatalkan admin di Gate 1 atau Gate 2 | Tampilkan status batal |

---

## 2. Geospatial & Reference Data (`routes_geo.py`)

### `GET /api/geo/plots`
Mengambil seluruh poligon petak lahan (12 petak pilot) beserta ringkasan NDVI terbaru untuk dirender di MapLibre.

**Response `200 OK`:**
```json
{
  "type": "FeatureCollection",
  "features": [
    {
      "type": "Feature",
      "geometry": {
        "type": "Polygon",
        "coordinates": [
          [
            [108.9912, -6.8825],
            [108.9935, -6.8825],
            [108.9935, -6.8842],
            [108.9912, -6.8842],
            [108.9912, -6.8825]
          ]
        ]
      },
      "properties": {
        "id": "11111111-1111-4111-8111-111111111101",
        "code": "BRB-WNS-01",
        "name": "Petak Klampok Utara 1",
        "village": "Klampok",
        "district": "Wanasari",
        "commodity": "bawang_merah",
        "area_ha": 1.25,
        "latest_ndvi": 0.642,
        "latest_obs_date": "2026-12-20",
        "is_noisy_demo": false
      }
    }
  ]
}
```

### `GET /api/geo/buyers`
Mengambil titik pembeli OSM (warung, katering, restoran, pasar di koridor Brebes–Tegal–Slawi).

**Query Params (opsional):** `?radius_km=25&buyer_type=restoran`

**Response `200 OK`:**
```json
{
  "type": "FeatureCollection",
  "features": [
    {
      "type": "Feature",
      "geometry": {
        "type": "Point",
        "coordinates": [109.0421, -6.8732]
      },
      "properties": {
        "id": "22222222-2222-4222-8222-222222222201",
        "osm_id": 891234501,
        "name": "RM Sate Blengong & Katering Brebes",
        "buyer_type": "restoran",
        "city": "Brebes",
        "demand_kg_per_week": 350,
        "max_price_per_kg": 34500,
        "contact_channel": "email",
        "contact_value": "pengadaan@rmbrebes.demo"
      }
    }
  ]
}
```

### `GET /api/geo/market-prices`
Mengambil harga pasar referensi terbaru (dengan *fallback cache* di PostgreSQL).

**Query Params (opsional):** `?commodity=bawang_merah`

**Response `200 OK`:**
```json
{
  "commodity": "bawang_merah",
  "region": "Brebes - Wanasari/Bulakamba",
  "reference_price_per_kg": 32000,
  "price_range": { "min": 29500, "max": 35000 },
  "source": "PIHPS / Panel Harga Pangan (Cached Snapshot)",
  "recorded_at": "2026-12-24T08:00:00+07:00",
  "is_fallback_cache": true
}
```

---

## 3. Agentic Workflow & Dual HITL (`routes_agent.py`)

### `POST /api/agent/runs`
Memulai eksekusi agen dari tujuan berbahasa natural. Backend menjalankan LangGraph hingga berhenti di `waiting_gate_1` atau ditolak otomatis di `rejected_uncertainty`.

**Request Body:**
```json
{
  "goal": "Bawang merah kami di klaster Wanasari-Bulakamba siap panen kapan dan jual ke siapa dengan margin terbaik?",
  "plot_codes": ["BRB-WNS-01"]
}
```
*(Catatan: `plot_codes` opsional. Jika kosong, agen memilih petak yang paling mendekati panen.)*

**Response `200 OK` — Skenario 1 (Lolos ke Gate 1):**
```json
{
  "run_id": "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
  "thread_id": "thread-9b1deb4d",
  "status": "waiting_gate_1",
  "goal": "Bawang merah kami di klaster Wanasari-Bulakamba siap panen kapan dan jual ke siapa dengan margin terbaik?",
  "trace_logs": [
    {
      "step": "fetch_ndvi_timeseries",
      "status": "ok",
      "timestamp": "2026-12-24T20:10:01+07:00",
      "summary": "Mengambil 16 observasi NDVI Sentinel-2 untuk petak BRB-WNS-01 (Klampok)."
    },
    {
      "step": "predict_harvest_stats",
      "status": "ok",
      "timestamp": "2026-12-24T20:10:02+07:00",
      "summary": "Estimasi panen 2026-12-29 (±1.4 hari, CI 95%), volume 1.200 kg. Lolos ambang ketidakpastian."
    },
    {
      "step": "match_buyers_and_route",
      "status": "ok",
      "timestamp": "2026-12-24T20:10:03+07:00",
      "summary": "Memilih 3 pembeli optimal di koridor Brebes-Tegal via OSRM."
    }
  ],
  "forecast": {
    "plot_id": "11111111-1111-4111-8111-111111111101",
    "plot_code": "BRB-WNS-01",
    "plot_name": "Petak Klampok Utara 1",
    "commodity": "bawang_merah",
    "harvest_date": "2026-12-29",
    "harvest_window_days": 1.4,
    "volume_kg": 1200,
    "volume_ci_low_kg": 1090,
    "volume_ci_high_kg": 1310,
    "uncertainty_score": 0.14,
    "is_reliable": true
  },
  "allocations": [
    {
      "buyer_id": "22222222-2222-4222-8222-222222222201",
      "buyer_name": "RM Sate Blengong & Katering Brebes",
      "buyer_type": "restoran",
      "allocated_kg": 350,
      "offer_price_per_kg": 33500,
      "distance_km": 6.8,
      "est_logistics_cost": 115000,
      "est_net_margin": 11610000
    },
    {
      "buyer_id": "22222222-2222-4222-8222-222222222202",
      "buyer_name": "Katering Bahari Tegal",
      "buyer_type": "katering",
      "allocated_kg": 500,
      "offer_price_per_kg": 34000,
      "distance_km": 17.4,
      "est_logistics_cost": 260000,
      "est_net_margin": 16740000
    }
  ],
  "route_geojson": {
    "type": "FeatureCollection",
    "features": [
      {
        "type": "Feature",
        "geometry": {
          "type": "LineString",
          "coordinates": [
            [108.9923, -6.8833],
            [109.0421, -6.8732],
            [109.1255, -6.8694]
          ]
        },
        "properties": {
          "total_distance_km": 24.2,
          "est_duration_min": 46,
          "routing_source": "osrm"
        }
      }
    ]
  },
  "uncertainty_alert": null,
  "buyer_replies": [],
  "final_order": null
}
```

**Response `200 OK` — Skenario 2 (Ditolak oleh Guardrail Ketidakpastian):**
```json
{
  "run_id": "4c8a1f20-9a11-4d2e-8c1a-77f01a229901",
  "thread_id": "thread-4c8a1f20",
  "status": "rejected_uncertainty",
  "goal": "Cek kesiapan panen dan tawarkan bawang merah dari petak BRB-BLK-11.",
  "trace_logs": [
    {
      "step": "fetch_ndvi_timeseries",
      "status": "ok",
      "timestamp": "2026-12-24T20:15:01+07:00",
      "summary": "Mengambil observasi NDVI untuk BRB-BLK-11 (Sidamulya). Tutupan awan rata-rata 62%."
    },
    {
      "step": "predict_harvest_stats",
      "status": "warning",
      "timestamp": "2026-12-24T20:15:02+07:00",
      "summary": "Interval ketidakpastian ±6.8 hari (> ambang batas 3.0 hari). Penawaran diblokir."
    }
  ],
  "forecast": {
    "plot_id": "11111111-1111-4111-8111-111111111111",
    "plot_code": "BRB-BLK-11",
    "plot_name": "Petak Sidamulya Selatan (Noisy)",
    "commodity": "bawang_merah",
    "harvest_date": "2027-01-03",
    "harvest_window_days": 6.8,
    "volume_kg": 950,
    "volume_ci_low_kg": 520,
    "volume_ci_high_kg": 1380,
    "uncertainty_score": 0.64,
    "is_reliable": false
  },
  "allocations": [],
  "route_geojson": null,
  "uncertainty_alert": {
    "reason": "Lebar interval prediksi (±6.8 hari) melebihi ambang aman (±3.0 hari) akibat derau awan pada citra Sentinel-2.",
    "action_required": "field_verification",
    "ticket_code": "VER-20261224-011",
    "checklist": [
      "Cek fisik leher batang (rebah >60%) di Petak BRB-BLK-11",
      "Ukur sampel berat umbi pada 3 titik acak"
    ]
  },
  "buyer_replies": [],
  "final_order": null
}
```

---

### `GET /api/agent/runs/{run_id}`
Mengambil *state* terbaru dari `agent_runs` (digunakan frontend untuk polling status `waiting_buyer` → `waiting_gate_2` atau memuat ulang halaman tanpa kehilangan progres).

**Response `200 OK`:** Struktur objek identik dengan response `POST /api/agent/runs` (dengan `buyer_replies` dan `final_order` terisi sesuai tahap).

> **Catatan Transisi Gate 2 (Demo 1 Pembeli vs Multi-Buyer):**
> - **Demo Utama (Disarankan 1 Pembeli Sintetis):** Saat 1 balasan pembeli masuk (`1 balasan -> waiting_gate_2`), status run langsung berpindah ke `waiting_gate_2` beserta draf `final_order`.
> - **Multi-Buyer:** Gate 2 terbuka saat minimal 1 balasan masuk (atau mengikuti kebijakan `all_replied` yang disepakati backend). Frontend memetakan `buyer_replies` terhadap `allocations` secara dinamis untuk menampilkan status per pembeli (sudah membalas vs masih menunggu balasan).

---

### `POST /api/agent/runs/{run_id}/approve-gate-1`
Keputusan Admin pada **Gate 1** (`Command(resume=...)` di LangGraph). Admin dapat menyetujui langsung, mengedit volume/harga, atau membatalkan sebelum *webhook*/email penawaran dikirim.

**Request Body:**
```json
{
  "decision": "approve",
  "admin_note": "Prioritaskan Katering Bahari, naikkan harga RM Brebes Rp500/kg.",
  "edited_allocations": [
    {
      "buyer_id": "22222222-2222-4222-8222-222222222201",
      "allocated_kg": 350,
      "offer_price_per_kg": 34000
    },
    {
      "buyer_id": "22222222-2222-4222-8222-222222222202",
      "allocated_kg": 500,
      "offer_price_per_kg": 34000
    }
  ]
}
```
*(Nilai `decision`: `"approve"` | `"reject"`)*

**Response `200 OK`:**
```json
{
  "run_id": "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
  "status": "waiting_buyer",
  "offers_dispatched": 2,
  "buyer_portal_url": "/buyer-reply/9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
  "dispatched_at": "2026-12-24T20:12:15+07:00"
}
```

---

### `POST /api/agent/runs/{run_id}/approve-gate-2`
Keputusan Admin pada **Gate 2** setelah balasan pembeli diterima dan draf pesanan tersusun. Menyetujui ini akan mengunci pesanan secara permanen.

**Request Body:**
```json
{
  "decision": "confirm_order",
  "admin_note": "Siap kirim pagi tanggal 29 Desember."
}
```
*(Nilai `decision`: `"confirm_order"` | `"cancel"`)*

**Response `200 OK`:**
```json
{
  "run_id": "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
  "status": "completed",
  "final_order": {
    "order_code": "ORD-BRB-20261229-001",
    "locked_at": "2026-12-24T20:18:00+07:00",
    "total_volume_kg": 850,
    "total_value_idr": 28900000,
    "items": [
      {
        "buyer_id": "22222222-2222-4222-8222-222222222201",
        "buyer_name": "RM Sate Blengong & Katering Brebes",
        "agreed_kg": 350,
        "agreed_price_per_kg": 34000
      },
      {
        "buyer_id": "22222222-2222-4222-8222-222222222202",
        "buyer_name": "Katering Bahari Tegal",
        "agreed_kg": 500,
        "agreed_price_per_kg": 34000
      }
    ]
  }
}
```

---

## 4. Incoming Buyer Webhook (`routes_webhook.py`)

### `POST /api/webhooks/buyer-reply`
Dipicu oleh halaman **Portal Respon Pembeli** (`/buyer-reply/[runId]`) atau *webhook* email/bot ketika pembeli menerima/menego penawaran. Endpoint ini membangunkan alur agen agar menyusun draf pesanan dan berhenti di `waiting_gate_2`.

**Request Body:**
```json
{
  "run_id": "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
  "buyer_id": "22222222-2222-4222-8222-222222222201",
  "action": "accept",
  "agreed_kg": 350,
  "agreed_price_per_kg": 34000,
  "buyer_note": "Setuju, kirim sebelum jam 09.00 WIB."
}
```
*(Nilai `action`: `"accept"` | `"counter"` | `"decline"`)*

**Response `200 OK`:**
```json
{
  "run_id": "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
  "status": "waiting_gate_2",
  "message": "Balasan pembeli diterima. Draf pesanan menunggu persetujuan Gate 2."
}
```

> **Catatan Kebijakan Transisi Gate 2:**
> - **Alur Demo Utama:** Disarankan menggunakan 1 pembeli sintetis agar 1 balasan webhook langsung memicu transisi ke `waiting_gate_2` (`1 balasan -> waiting_gate_2`).
> - **Alur Multi-Buyer:** Jika penawaran dikirim ke lebih dari 1 pembeli, Gate 2 terbuka saat minimal 1 balasan masuk (atau sesuai kebijakan `all_replied` yang disepakati backend; apabila masih menunggu kuorum `all_replied`, `status` dapat tetap `waiting_buyer` sementara balasan tercatat di `buyer_replies`) dengan UI menampilkan status per pembeli.

---

## 5. Format Error Standar

Seluruh error `4xx` / `5xx` menggunakan bentuk JSON yang konsisten agar mudah ditangani di `frontend/src/lib/api.ts`:

```json
{
  "error_code": "INVALID_STATE_TRANSITION",
  "message": "Run ini tidak sedang menunggu persetujuan Gate 1.",
  "detail": { "current_status": "waiting_buyer" }
}
```

Kode status umum:
- `400 Bad Request`: Parameter tidak valid.
- `404 Not Found`: `run_id` atau `plot_code` tidak ditemukan.
- `409 Conflict`: Aksi persetujuan/webhook tidak sesuai status run saat ini.
- `422 Unprocessable Entity`: Validasi payload Pydantic gagal.
- `500 Internal Server Error`: Gangguan server / database.