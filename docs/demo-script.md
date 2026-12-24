# Skenario Video Demo

Kerangka skenario demo untuk presentasi AgroMatch Agent (Tech League 2026).

> **Status:** Outline awal (placeholder).

## Skenario 1: End-to-End Allocation & Dual HITL
1. Tampilkan peta koperasi (12 petak + 25 pembeli) di dashboard utama.
2. Masukkan tujuan berbahasa natural melalui `AgentInput`.
3. Amati penalaran dan pemanggilan tool secara real-time pada `TraceLogPanel`.
4. Review dan sesuaikan alokasi pada **Approval Gate 1**, lalu kirim penawaran.
5. Buka `/buyer-reply/[runId]` sebagai pembeli dan kirim respon (trigger webhook).
6. Kembali ke dashboard, lakukan konfirmasi akhir pada **Approval Gate 2** untuk mengunci pesanan.

## Skenario 2: Uncertainty Guardrail (Petak Noisy)
1. Jalankan skenario yang melibatkan 2 petak dengan data NDVI noisy.
2. Tunjukkan conditional edge pada graf yang memicu peringatan ketidakpastian (*prediction interval* melewati threshold).
3. Verifikasi bagaimana operator meninjau risiko tersebut di **Approval Gate 1** sebelum penawaran diteruskan.
