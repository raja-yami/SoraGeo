# Skenario Video Demo

Kerangka skenario demo untuk presentasi **Sora (SoraGeo)** (Tech League 2026).

> **Status:** Sudah dicoba dengan agen asli pada 25 Desember 2026. Angkanya mengikuti data contoh di `db/seed.sql`.

## Skenario 1: End-to-End Allocation & Dual HITL (`bawang_merah` — `BRB-WNS-01`)
1. Tampilkan peta koperasi Kabupaten Brebes (Klaster Wanasari & Bulakamba, pusat `[109.0, -6.852]`, 12 petak pilot + titik pembeli OSM koridor Brebes–Tegal–Slawi) di dashboard utama.
2. Masukkan tujuan berbahasa natural melalui `AgentInput` untuk komoditas `bawang_merah` pada petak `BRB-WNS-01` (Klampok Utara 1).
3. Amati penalaran dan pemanggilan tool pada `TraceLogPanel` hingga status `waiting_gate_1`.
4. Review dan sesuaikan alokasi/harga pada **Approval Gate 1** (`POST /api/agent/runs/{run_id}/approve-gate-1`), lalu kirim penawaran sehingga status menjadi `waiting_buyer`.
5. Dari panel penawaran di dashboard, buka tautan tiap pembeli (`/buyer-reply/[token]`). Pembeli pertama menerima, pembeli kedua menawar, pembeli ketiga menerima. Status tetap `waiting_buyer` sampai balasan terakhir masuk, lalu menjadi `waiting_gate_2`.
6. Kembali ke dashboard, lakukan konfirmasi akhir pada **Approval Gate 2** (`POST /api/agent/runs/{run_id}/approve-gate-2` dengan `decision: "confirm_order"`) untuk mengunci pesanan (`status: "completed"`, kode `order_code`).

## Skenario 2: Uncertainty Guardrail (Petak Noisy `BRB-BLK-11`)
1. Jalankan skenario untuk petak `BRB-BLK-11` (Petak Luwungragi Selatan — *noisy*, tutupan awan tinggi).
2. Tunjukkan conditional edge pada graf yang mendeteksi lebar interval prediksi melewati ambang aman (±8.7 hari > ±3.0 hari).
3. Verifikasi bahwa penawaran diblokir otomatis dengan status `rejected_uncertainty` beserta `uncertainty_alert`, kode tiket verifikasi lapangan (`VER-<tanggal>-011`), dan `checklist` pengecekan fisik tanpa masuk ke Approval Gate 1.
