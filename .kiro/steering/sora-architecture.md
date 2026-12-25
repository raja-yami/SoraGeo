---
inclusion: always
---

# Aturan arsitektur Sora (SoraGeo)

Berlaku untuk semua perubahan di `backend/`. Kontrak wire: `docs/api-contract.md`.

## Angka hanya dari kode deterministik
- Gemini tidak boleh mengarang angka panen, harga, volume, jarak, atau margin. Gemini hanya memilih
  petak dan jenis pembeli lewat tool baca-saja, dan pilihannya divalidasi terhadap database.
- Semua perhitungan ada di `backend/app/quant/` (Python murni: scipy/numpy) dan query PostGIS.
- Teks `trace_logs` dibuat dari template di kode, bukan dari keluaran LLM.

## Penawaran dan HITL
- `dispatch_offers` TIDAK BOLEH didaftarkan sebagai tool Gemini. Penawaran hanya dikirim node
  `BuyerFlow.dispatch_offers` (P4), yang hanya bisa dicapai dari cabang `approve` `approval_gate_1`.
- Graf memakai tepat 3 `interrupt()`: `gate_1`, `wait_for_buyers` (milik BuyerFlow), `gate_2`.
- Resume selalu `Command(resume={interrupt_id: payload})`, tidak pernah nilai polos, supaya payload
  tidak masuk ke interrupt yang salah.
- Kuorum tunggu pembeli mengikuti P4: putaran tertutup saat `all_replied`, atau admin memanggil
  `POST /api/agent/runs/{run_id}/continue`. Jangan buat jalur lain ke Gate 2.

## Persistensi
- Setiap kali graf berhenti (di interrupt atau selesai), state run di-UPSERT ke `agent_runs`.
  `RunSyncedGraph` (`app/agent/run_store.py`) melakukannya untuk semua pemanggil `invoke`,
  termasuk `continue_run` milik P4.
- Checkpoint LangGraph (PostgresSaver) adalah sumber kebenaran, `agent_runs` cerminannya.

## Rahasia dan koneksi
- Jangan commit atau hardcode `DATABASE_URL`, `GEMINI_API_KEY`, atau token Telegram. Baca dari
  `app.config.settings`. Contoh nilai hanya di `backend/.env.example`.
- Koneksi database hanya lewat `app.db.create_pool` (`prepare_threshold=None` untuk PgBouncer).

## Ketahanan demo
- Bila `GEMINI_API_KEY` kosong, kuota habis, atau Gemini galat, planner beralih ke planner
  deterministik. Demo tidak boleh crash karena Gemini.
- Bila OSRM gagal, jarak = Haversine x 1.3.

## Batas kepemilikan
- Jangan ubah `frontend/` (P3 & P4). Jangan ubah perilaku `app/offers/`, `buyer_flow.py`,
  `routes_offers.py`, dan `routes_webhook.py` (P4) tanpa koordinasi.
- Nama step `trace_logs`: `fetch_ndvi_timeseries`, `predict_harvest_stats`,
  `match_buyers_and_route`, `dispatch_offers_gate_1`, `process_buyer_replies`,
  `confirm_order_gate_2`. Jangan menambah nama step baru tanpa memperbarui kontrak.
