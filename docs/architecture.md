# Arsitektur Agentic & Dual HITL

Dokumen ini merangkum alur kerja agentic **Sora (SoraGeo)** untuk kebutuhan proposal teknis Tech League 2026.

- **Wilayah Pilot:** Kabupaten Brebes (Klaster Wanasari & Bulakamba — Klampok, Sawojajar, Luwungragi; pusat `[109.0, -6.852]`)
- **Komoditas Default:** `bawang_merah` (*Allium cepa* var. *ascalonicum*)

> **Status:** Sesuai dengan `backend/app/agent/graph.py`.

## Arsitektur sistem

![Arsitektur sistem: dasbor dan halaman pembeli di Vercel, backend FastAPI di Railway, PostgreSQL dan PostGIS di Supabase](images/arsitektur.png)

Gemini hanya memilih petak dan jenis pembeli. Tanggal panen, jumlah, harga, jarak, dan ongkos kirim dihitung oleh kode. Pengiriman penawaran berjalan setelah pengurus menyetujui Gate 1.

## Alur kerja pengguna

![Alur kerja pengurus, agen, dan pembeli](images/alur.png)

## Diagram Alur (LangGraph StateGraph + Dual HITL)

```mermaid
flowchart TD
    A["Input Tujuan (Operator Koperasi)\nPOST /api/agent/runs"] --> B["Planner Node (Gemini Function Calling)\nstatus: running"]
    B --> C["Tool Calls: NDVI, OSM Buyers, Market Prices"]
    C --> D["Quant: NDVI Curve Fitting & Prediction Interval"]
    D --> E{"Uncertainty Guardrail\n(Melebihi Threshold?)"}
    E -- "Ya (Noisy / Tinggi)" --> F["Blokir Penawaran & Buat Tiket field_verification\nstatus: rejected_uncertainty"]
    E -- "Tidak (Aman)" --> G["Optimizer Alokasi & Rute (OSRM + Fallback)"]
    G --> H["Approval Gate 1 (HITL Interrupt #1)\nstatus: waiting_gate_1"]
    H -- "reject" --> X["Dibatalkan\nstatus: cancelled"]
    H -- "approve" --> I["Kirim Penawaran, 1 Token per Pembeli\nstatus: waiting_buyer"]
    I --> J["Webhook: POST /api/webhooks/buyer-reply"]
    J --> M{"Semua Membalas\natau Admin Lanjut?"}
    M -- "Belum" --> I
    M -- "Ya" --> K["Approval Gate 2 (HITL Interrupt #2)\nstatus: waiting_gate_2"]
    K -- "cancel" --> X
    K -- "confirm_order" --> L["Kunci Pesanan & Terbitkan order_code\nstatus: completed"]
```

## Siklus Status Agent Run
`running` → (`rejected_uncertainty` | `waiting_gate_1`) → (`cancelled` | `waiting_buyer`) → `waiting_gate_2` → (`cancelled` | `completed`).

## Komponen Kunci
- **State Persistence:** `PostgresSaver` menyimpan checkpoint graf sehingga eksekusi dapat dijeda dan dilanjutkan di dua interrupt gate.
- **Uncertainty Guardrail:** Conditional edge mendeteksi petak dengan lebar *prediction interval* NDVI tinggi (mis. `BRB-BLK-11` noisy pada seed). Jika melewati ambang aman, agen otomatis memblokir penawaran, mengubah status menjadi `rejected_uncertainty`, dan menerbitkan tiket verifikasi lapangan (`action_required: "field_verification"`, kode `VER-...`) tanpa melanjutkan ke Approval Gate 1.
- **Menunggu Pembeli:** Node `await_buyer_replies` memakai `interrupt()` sebagai jeda, bukan sebagai gerbang persetujuan. Webhook melanjutkannya dengan id interrupt itu, sehingga balasan pembeli tidak bisa terbaca sebagai persetujuan Gate 2. Pengiriman penawaran tidak didaftarkan sebagai tool Gemini.
- **Dual Human-in-the-Loop:** Operator memvalidasi/mengedit estimasi & alokasi sebelum pengiriman penawaran (Gate 1, `POST /api/agent/runs/{run_id}/approve-gate-1`), lalu mengunci pesanan akhir setelah semua respon pembeli masuk melalui `POST /api/webhooks/buyer-reply` (Gate 2, `POST /api/agent/runs/{run_id}/approve-gate-2`).

## Skema basis data

![Skema basis data](images/skema.png)

- Panah penuh adalah `FOREIGN KEY`. Panah putus-putus adalah hubungan yang dijaga oleh kode, belum oleh database.
- Tabel `plots`, `ndvi_timeseries`, `buyers`, `market_prices`, dan `agent_runs` ada di `db/schema.sql`. Tabel `offer_rounds` dan `offers` ada di `db/offers.sql`.
- Tabel `checkpoints` dibuat oleh `PostgresSaver` saat backend pertama kali dijalankan. Gambar ini tidak memuat semua kolom.

## Batasan yang diketahui

- NDVI masih data simulasi. Data Sentinel-2 asli belum masuk.
- Model panen menganggap NDVI terus naik sampai hari panen. Daun bawang merah menguning dan rebah menjelang panen, jadi NDVI aslinya akan turun di akhir musim. Model perlu disesuaikan sebelum memakai data Sentinel-2.
- Produktivitas per hektare, biaya angkut, dan kapasitas armada 1.000 kg masih asumsi.
