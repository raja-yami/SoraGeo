# Skenario Video Demo

Kerangka skenario demo untuk presentasi **Sora (SoraGeo)** (Tech League 2026).

> **Status:** Outline awal (diselaraskan dengan `docs/api-contract.md`).

## Skenario 1: End-to-End Allocation & Dual HITL (`bawang_merah` — `BRB-WNS-01`)
1. Tampilkan peta koperasi Kabupaten Brebes (Klaster Wanasari & Bulakamba, pusat `[108.995, -6.885]`, 12 petak pilot + titik pembeli OSM koridor Brebes–Tegal–Slawi) di dashboard utama.
2. Masukkan tujuan berbahasa natural melalui `AgentInput` untuk komoditas `bawang_merah` pada petak `BRB-WNS-01` (Klampok Utara 1).
3. Amati penalaran dan pemanggilan tool pada `TraceLogPanel` hingga status `waiting_gate_1`.
4. Review dan sesuaikan alokasi/harga pada **Approval Gate 1** (`POST /api/agent/runs/{run_id}/approve-gate-1`), lalu kirim penawaran sehingga status menjadi `waiting_buyer`.
5. Buka `/buyer-reply/[runId]` sebagai pembeli dan kirim respon (`accept` / `counter` / `decline`) yang memicu webhook `POST /api/webhooks/buyer-reply` hingga status menjadi `waiting_gate_2`.
6. Kembali ke dashboard, lakukan konfirmasi akhir pada **Approval Gate 2** (`POST /api/agent/runs/{run_id}/approve-gate-2` dengan `decision: "confirm_order"`) untuk mengunci pesanan (`status: "completed"`, kode `order_code`).

## Skenario 2: Uncertainty Guardrail (Petak Noisy `BRB-BLK-11`)
1. Jalankan skenario untuk petak `BRB-BLK-11` (Petak Sidamulya Selatan — *noisy*, tutupan awan tinggi).
2. Tunjukkan conditional edge pada graf yang mendeteksi lebar interval prediksi melewati ambang aman (±6.8 hari > ±3.0 hari).
3. Verifikasi bahwa penawaran diblokir otomatis dengan status `rejected_uncertainty` beserta `uncertainty_alert`, kode tiket verifikasi lapangan (`VER-20261224-011`), dan `checklist` pengecekan fisik tanpa masuk ke Approval Gate 1.
