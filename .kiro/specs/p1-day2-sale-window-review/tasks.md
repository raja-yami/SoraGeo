# Implementation Plan

## Overview

Paket A (tugas 1–10) menambah Penilai_Waktu_Jual, Validasi_Pertama, dan Validasi_Kedua di graf. Urutannya:
1. Tes eksplorasi Kasus A dan B ditulis lebih dulu dan harus gagal di `main`.
2. Tes pelestarian ditulis dan harus lulus di `main`.
3. Perbaikan diterapkan, lalu semua tes dijalankan.

Paket B (tugas 11–12) opsional dan hanya dikerjakan bila K6 disetujui. Paket B dikerjakan di branch terpisah dan tidak bergantung pada Paket A.

Implementasi tidak boleh dimulai sebelum tugas 1 selesai, yaitu sebelum keputusan K1 tentang petak lewat panen disepakati tim.

## Tasks

- [x] 1. Checkpoint 0: keputusan produk dan branch kerja
  - Pastikan K1–K5 dan K8 di requirements.md sudah disepakati tim. Bila ada yang berbeda dari rekomendasi, perbarui kriteria terdampak di requirements.md dan bagian terkait di design.md dulu, lalu tanyakan ke pengguna sebelum lanjut.
  - Jalankan `git fetch`. Pastikan `main` sama dengan `origin/main` dan working tree bersih, lalu buat branch lokal `feat/p1-sale-window-guard` dari `main`. Jangan push.
  - Jalankan suite baseline dengan dan tanpa `TEST_DATABASE_URL` (database tes lokal, bukan produksi). Catat jumlahnya. Acuan 28 Des: 187 lulus dengan DB, serta 131 lulus dan 56 dilewati tanpa DB.
  - _Requirements: 8.7, 10.5, 10.6, 10.7_

- [x] 2. Tes eksplorasi dan pelestarian sebelum perbaikan
  - [x] 2.1 Tulis helper dan tes contoh Kasus A dan B
    - Buat `backend/tests/sale_window_helpers.py` berisi:
      - `Clock`: jam WIB yang bisa diganti antara draf dan persetujuan.
      - `RecordingFlow`: turunan `BuyerFlow` yang hanya mencatat panggilan `dispatch_offers` dan `await_buyer_replies`.
      - Fungsi pembuat graf dengan `FakeRepo`, `InMemorySaver`, dan `Planner(None)`.
      - Fungsi `draft(...)`, `approve(...)`, dan `reject(...)` yang memakai `Command(resume={interrupt_id: payload})`.
    - Di `backend/tests/test_agent_graph_sale_window.py`, tulis dua tes:
      - Kasus A: BRB-WNS-05, draf dan persetujuan 2 Jan 2027. Harapannya status `rejected_uncertainty` dan dispatch tidak dipanggil.
      - Kasus B: BRB-WNS-01, draf 10 Jan dan persetujuan 17 Jan 2027. Harapannya dispatch tidak dipanggil.
    - Jalankan di `main`. Kedua tes harus gagal dan contoh baliknya dicatat.
    - _Requirements: 2.2, 3.2_
  - [x] 2.2 Tulis property test untuk Property 3
    - Di `test_agent_graph_sale_window.py`: 12 petak × d draf {−4, −1, 0, 1, 2, 3, 6} × jeda persetujuan {0, 1, 4}, dengan approve tanpa edit. Harapannya dispatch dipanggil tepat ketika forecast andal dan d ≥ 0 di kedua titik. Bila tidak dipanggil, status `rejected_uncertainty` dan tidak ada interrupt yang menunggu.
    - Jalankan di `main`. Tes ini harus gagal.
    - **Property 3: Dispatch hanya bila waktu jual layak di kedua titik**
    - **Validates: Requirements 2.1, 2.2, 3.1, 3.2, 3.7**
  - [x] 2.3 Tulis property test untuk Property 4
    - Di `backend/tests/test_agent_graph_preservation.py`: petak andal × d persetujuan −5..5, dengan keputusan reject. Harapannya `cancelled`, entri terakhir `dispatch_offers_gate_1` `warning`, dan dispatch tidak dipanggil. Harus lulus di `main`.
    - **Property 4: Penolakan Gate 1 selalu membatalkan**
    - **Validates: Requirements 3.4**
  - [x] 2.4 Tulis property test untuk Property 6
    - Di `test_agent_graph_preservation.py`: BRB-BLK-11 dan BRB-BLK-12 × setiap hari 28 Des 2026–20 Feb 2027. Status, `reason`, `checklist`, `action_required`, dan step trace harus sama dengan keluaran Guardrail_Statistik yang dibangun dari template `main`. Hanya tanggal `ticket_code` yang boleh berbeda. Harus lulus di `main`.
    - **Property 6: Prioritas guardrail statistik**
    - **Validates: Requirements 2.5**
  - [x] 2.5 Tulis property test untuk Property 7
    - Di `test_agent_graph_preservation.py`: petak andal × d 0..10.
      - `forecast`, `allocations`, `route_geojson`, dan `logistics` harus sama dengan `forecast_harvest` dan `optimizer.plan_distribution`.
      - Untuk d ≥ 3, teks dan status `predict_harvest_stats` harus sama dengan template `main`.
      - Sesudah approve dengan edit acak (`random.Random(seed)`), alokasi yang sampai ke dispatch harus sama dengan `apply_gate_1_edits`.
    - Harus lulus di `main`.
    - **Property 7: Angka dan teks non-hold sama dengan main**
    - **Validates: Requirements 2.4, 3.3, 8.2**
  - [x] 2.6 Tulis property test untuk Property 9
    - Di `test_agent_graph_preservation.py`: setiap hari 28 Des 2026–19 Jan 2027, tujuan tanpa petak. Harapannya `waiting_gate_1` dengan alokasi tidak kosong. Harus lulus di `main`.
    - **Property 9: Demo tersedia sepanjang masa penjurian**
    - **Validates: Requirements 8.5**
  - [x] 2.7 Tulis tes contoh pelestarian Gate 2 dan kapasitas armada
    - Di `test_agent_graph_preservation.py`:
      - Tes Gate 2: Gate 1 disetujui saat d = 3, Gate 2 dikunci saat tanggal panen sudah lewat, dan status tetap `completed`. Pakai `RecordingFlow` dengan balasan pembeli tiruan.
      - Tes kapasitas: total alokasi BRB-WNS-01 2.500 kg dan `LogisticsParams().capacity_kg` 2.500.
    - Harus lulus di `main`.
    - _Requirements: 6.7, 8.3_

- [x] 3. Penilai_Waktu_Jual
  - [x] 3.1 Buat `backend/app/quant/sale_window.py`
    - `SaleTiming` (frozen dataclass), `to_state(checked_at)`, `wib_date(moment)`, dan `assess_sale_timing(harvest_date, window_days, today, lead_days)` sesuai design.
    - Modul hanya mengimpor `app.clock.WIB`. Kode Sesi 2 tidak di-cherry-pick.
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8_
  - [x] 3.2 Tulis property test untuk Property 1
    - Di `backend/tests/test_sale_window.py`: enumerasi d −60..60 × w {0; 0,5; 1,0; 1,5; 2,9; 3,0} × lead {1, 2, 3, 5}, dibandingkan dengan model acuan.
    - **Property 1: Klasifikasi waktu jual sesuai model acuan**
    - **Validates: Requirements 1.1, 1.2, 1.3, 1.4, 1.5**
  - [x] 3.3 Tulis property test untuk Property 2
    - Di `test_sale_window.py`: instan tiap 30 menit selama tiga hari di sekitar tengah malam WIB, dalam lima zona waktu.
    - **Property 2: Tanggal WIB dari zona apa pun**
    - **Validates: Requirements 1.6, 7.5**
  - [x] 3.4 Tulis tes kasus tepi Penilai_Waktu_Jual
    - Di `test_sale_window.py`:
      - `ValueError` untuk lebar negatif, NaN, tak hingga, lead 0, dan waktu tanpa zona.
      - 23.59 WIB dan 00.00 WIB hari berikutnya memberi tanggal yang berbeda.
      - Modul tidak mengimpor `app.agent`, `app.db`, atau `httpx`.
    - _Requirements: 1.7, 1.8, 7.4_

- [x] 4. Jam yang dapat disuntik
  - [x] 4.1 Ubah sumber jam di `backend/app/agent/graph.py`
    - Ubah parameter menjadi `build_agent_graph(..., clock=None)`, tambah `_wib_now()` yang memanggil `now_wib` lewat nama global modul, dan tambah `AgentNodes._today()` yang memakai `wib_date`. `create_agent_graph` tidak diubah.
    - _Requirements: 7.1, 7.2_
  - [x] 4.2 Sematkan tanggal di `backend/tests/test_agent_api.py`
    - Tambah satu fixture autouse yang memasang `monkeypatch.setattr("app.agent.graph.now_wib", ...)` ke 28 Desember 2026 09.00 WIB. Assertion yang sudah ada tidak diubah.
    - _Requirements: 7.3, 8.6_
  - [x] 4.3 Tulis tes contoh sumber jam
    - Di `test_agent_graph_sale_window.py`:
      - Graf tanpa argumen `clock` memakai `now_wib` yang di-`monkeypatch`.
      - Tanggal di `ticket_code`, teks alasan, dan timestamp trace berasal dari Jam_Agen yang sama.
    - _Requirements: 7.1, 7.2_

- [x] 5. Validasi_Pertama
  - [x] 5.1 Tambah kunci internal `sale_window: dict[str, Any] | None` di `backend/app/agent/state.py`
    - _Requirements: 2.6_
  - [x] 5.2 Tambah penilaian waktu di `predict_harvest_stats`
    - Untuk forecast andal: panggil `assess_sale_timing(..., MIN_LEAD_DAYS)`, simpan `sale_window` dengan `checked_at` `draft`, lalu tulis teks dan status trace sesuai template design.
    - `proceed` memakai teks `main` tanpa perubahan. Cabang forecast null atau tidak andal tidak diubah.
    - _Requirements: 2.1, 2.3, 2.4, 4.6_
  - [x] 5.3 Tambah cabang penahanan sebelum alokasi
    - Ubah `_after_prediction` agar `hold` diarahkan ke `uncertainty_guardrail`.
    - Tambah cabang awal di `uncertainty_guardrail` yang memanggil `_timing_hold(state, stage="draft")`.
    - Tulis `_timing_hold` beserta template `reason`, `checklist`, `ticket_code`, dan `action_required` `field_verification`. Template memakai `today` dari `sale_window`.
    - _Requirements: 2.2, 2.5, 4.1, 4.2, 4.3, 4.4, 4.5, 4.8_
  - [x] 5.4 Tulis tes contoh Validasi_Pertama
    - Di `test_agent_graph_sale_window.py`:
      - BRB-WNS-05 pada 30 Des (hari ini, `warn`) dan 29 Des (1 hari lagi, `warn`, rentang mencakup hari ini).
      - 27 Des (tepat 3 hari, `proceed`, teks sama dengan `main`).
      - Pilihan otomatis pada 26 Jan 2027 ditahan.
      - `run_response` tidak memuat `sale_window`.
    - _Requirements: 2.3, 2.4, 2.6, 4.6_

- [x] 6. Validasi_Kedua
  - [x] 6.1 Tambah penilaian ulang di `approval_gate_1`
    - Urutannya: sesudah keputusan selain `approve` dibatalkan seperti di `main`, hitung ulang waktu dari `state["forecast"]` dan `self._today()`.
    - `hold`, atau forecast/`harvest_date` hilang, memanggil `_timing_hold(state, stage="gate_1", decision=decision)` dengan entri `dispatch_offers_gate_1` `warning`. Edit Gate 1 baru diterapkan sesudah pemeriksaan ini.
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.8, 4.7_
  - [x] 6.2 Ubah `_after_gate_1` agar hanya status `running` yang diteruskan ke `dispatch_offers`
    - _Requirements: 3.7_
  - [x] 6.3 Tulis property test untuk Property 5
    - Di `test_agent_graph_sale_window.py`: draf dibuat saat d = 5 dengan instance pertama. Resume dilakukan oleh instance baru yang berbagi `InMemorySaver`, lalu hasilnya dibandingkan dengan resume oleh instance pertama. Dicoba untuk d persetujuan {−3, −1, 0, 2, 4} × {approve, reject} × petak andal.
    - **Property 5: Restart tidak melewati validasi**
    - **Validates: Requirements 3.5**
  - [x] 6.4 Tulis property test untuk Property 8
    - Di `test_agent_graph_sale_window.py`, pakai semua penahanan yang dibangkitkan generator Property 3:
      - `reason` memuat kode petak, tanggal, hari ini, jumlah hari, dan "Belum diketahui apakah".
      - `reason` tidak memuat "interval", "derau", atau "±".
      - `ticket_code` sesuai regex dan tanggalnya hari ini.
      - Step trace termasuk dalam `CONTRACT_STEPS`, dan status termasuk dalam tujuh nilai kontrak.
    - **Property 8: Isi penahanan sesuai template dan kontrak**
    - **Validates: Requirements 4.2, 4.3, 4.4, 4.5, 4.8, 5.1**
  - [x] 6.5 Tulis tes contoh Validasi_Kedua
    - Di `test_agent_graph_sale_window.py`:
      - Checkpoint yang `sale_window`-nya dikosongkan lewat `update_state` tetap ditahan.
      - Forecast yang dihapus lewat `update_state` menghasilkan penahanan dengan alasan "Draf … tidak memuat tanggal perkiraan panen".
      - Untuk Kasus B: trace `dispatch_offers_gate_1` berstatus `warning`, `gate_1_decision` tersimpan, `allocations` kosong, dan `route_geojson` null.
    - _Requirements: 3.6, 3.8, 4.7_

- [x] 7. Checkpoint 1: graf tervalidasi tanpa database
  - Jalankan seluruh tes tanpa `TEST_DATABASE_URL`. Tes 2.1 dan 2.2 sekarang harus lulus, Property 1–9 lulus, dan tes lama lulus tanpa diubah selain fixture di 4.2. Tanyakan ke pengguna bila ada yang gagal atau ada pertanyaan.
  - _Requirements: 8.6, 8.7_

- [x] 8. Integrasi API dengan PostgreSQL lokal
  - [x] 8.1 Tulis tes API Kasus A di `backend/tests/test_sale_window_api.py`
    - Jam disematkan ke 2 Jan 2027, lalu `POST /api/agent/runs` untuk BRB-WNS-05. Harapannya:
      - HTTP 200, `rejected_uncertainty`, dan `uncertainty_alert` berisi `field_verification`.
      - `/offers` membalas 404, dan Gate 1 serta Gate 2 membalas 409 `INVALID_STATE_TRANSITION`.
      - 0 baris `offer_rounds` dan `offers`, serta 0 panggilan `TelegramNotifier.send_offer` (spy).
    - _Requirements: 5.4, 5.5, 6.3, 6.4_
  - [x] 8.2 Tulis tes API Kasus B
    - Draf dibuat 10 Jan 2027 lalu disetujui 17 Jan 2027. Harapannya:
      - HTTP 200, `rejected_uncertainty`, `offers_dispatched` 0, `offers` kosong, serta `buyer_portal_url` dan `dispatched_at` null.
      - Approve ulang dan Gate 2 membalas 409, dan baris `agent_runs` berstatus `rejected_uncertainty`.
      - 0 baris penawaran dan 0 panggilan `send_offer`.
    - _Requirements: 5.2, 5.3, 5.5, 6.3, 6.4, 6.5_
  - [x] 8.3 Tulis tes API untuk `warn` yang tetap mengirim
    - Draf 28 Des, disetujui 9 Jan 2027 (d = 2). Harapannya `waiting_buyer`, satu set penawaran, dan approve ulang membalas 409 tanpa baris tambahan.
    - _Requirements: 3.3, 6.5_
  - [x]* 8.4 Tulis tes restart di atas PostgresSaver
    - Draf dibuat, lalu `app.state.agent_graph` diganti dengan `create_agent_graph` baru, lalu persetujuan diproses sesudah tanggal panen lewat. Harapannya ditahan dan 0 penawaran.
    - _Requirements: 3.5_
  - [x]* 8.5 Tulis tes kompatibilitas checkpoint untuk rollback
    - Di `backend/tests/test_checkpoint_compat.py`: checkpoint yang memuat `sale_window` dibaca dan di-resume oleh graf yang skemanya tidak punya kunci itu, tanpa galat.
    - _Requirements: 3.6_

- [x] 9. Dokumentasi
  - [x] 9.1 Perbarui kontrak dan arsitektur
    - Docstring `graph.py`.
    - Di `docs/api-contract.md`: baris `rejected_uncertainty` dan catatan respons `approve-gate-1` yang ditahan.
    - Di `docs/architecture.md`: diagram dan teks Validasi_Pertama dan Validasi_Kedua.
    - Minta P4 meninjau.
    - _Requirements: 10.1, 10.2_
  - [x] 9.2 Perbarui catatan BRB-WNS-01 di `docs/demo-script.md`
    - Petak itu ditahan bila dipilih langsung sesudah 11 Januari 2027. Minta P4 meninjau.
    - _Requirements: 10.3_
  - [x] 9.3 Tambah baris Kiro 28 Desember 2026 di `docs/catatan-ai.md`
    - Isi kolom "Diperiksa oleh" dengan `_isi_`, bukan nama siapa pun.
    - _Requirements: 10.4_

- [x] 10. Checkpoint 2: regresi penuh Paket A
  - Verifikasi Codex 28 Des 2026: 256 lulus dengan PostgreSQL/PostGIS lokal sementara, 190 lulus dan 66 dilewati tanpa database. Kontrak respons dan lingkup file diperiksa terhadap main 7a34449. Belum commit atau push.
  - Jalankan seluruh suite dengan dan tanpa `TEST_DATABASE_URL` (database lokal).
  - Pastikan `git diff --stat main --` untuk `frontend/`, `backend/app/offers/`, `buyer_flow.py`, `routes_offers.py`, `routes_webhook.py`, `ndvi_forecast.py`, `optimizer.py`, `db/`, dan `seed_replica.py` kosong. Pastikan juga tidak ada status, kode galat, atau kunci respons baru.
  - Commit lokal hanya setelah Haikal menyetujui. Jangan push. Tanyakan ke pengguna bila ada pertanyaan.
  - _Requirements: 5.6, 5.7, 6.1, 6.2, 6.6, 6.8, 8.1, 8.6, 8.7, 10.5, 10.6_

- [ ]* 11. Paket B: anggaran waktu planner global (opsional, hanya bila K6 disetujui)
  - [ ]* 11.1 Siapkan branch dan verifikasi timeout per panggilan sampai ke httpx
    - Buat branch lokal `feat/p1-planner-time-budget` dari `main`, bukan dari branch Paket A.
    - Di `backend/tests/test_planner_budget.py`, tulis tes dengan `genai.Client` dan `HttpOptions(httpx_client=httpx.Client(transport=httpx.MockTransport(...)))` yang memeriksa `request.extensions["timeout"]` dari `GenerateContentConfig(http_options=...)` per panggilan.
    - Bila SDK tidak meneruskan timeout per panggilan, hentikan Paket B dan laporkan.
    - _Requirements: 9.2, 9.8_
  - [ ]* 11.2 Implementasikan anggaran waktu di `backend/app/agent/planner.py`
    - Konstanta `PLANNER_TIME_BUDGET_SECONDS` dan `MIN_CALL_SECONDS`, serta `PlannerTimeout`.
    - Parameter `Planner(time_budget_seconds=None, monotonic=...)` dan `GeminiPlanner.plan(..., deadline=None)`.
    - Timeout per panggilan `min(call_timeout, sisa)`. Sisa waktu diperiksa sebelum setiap giliran, retry, tool call, dan model cadangan.
    - `sleep` dan `monotonic` bisa disuntik. `create_planner` meneruskan anggaran.
    - Teks `fallback_reason` dari template.
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.5, 9.7_
  - [ ]* 11.3 Tulis property test untuk Property 10
    - Di `test_planner_budget.py`: 200 skenario `random.Random(seed)` dengan jam palsu dan FakeGemini yang memajukan jam sesuai timeout yang diterimanya.
    - **Property 10: Batas waktu total planner**
    - **Validates: Requirements 9.1, 9.3**
  - [ ]* 11.4 Tulis property test untuk Property 11
    - Di `test_planner_budget.py`: setiap timeout yang tercatat paling besar `min(gemini_timeout_seconds, sisa)`.
    - **Property 11: Batas waktu per panggilan**
    - **Validates: Requirements 9.2**
  - [ ]* 11.5 Tulis property test untuk Property 12
    - Di `test_planner_budget.py`: exception berisi penanda rahasia acak tidak pernah muncul di `fallback_reason`.
    - **Property 12: Alasan fallback aman**
    - **Validates: Requirements 9.4**
  - [ ]* 11.6 Tulis property test untuk Property 13
    - Di `test_planner_budget.py`: untuk skenario cepat, Plan dan urutan model sama dengan Planner tanpa anggaran.
    - **Property 13: Perilaku planner sama bila Gemini cepat**
    - **Validates: Requirements 9.6**
  - [ ]* 11.7 Tulis tes contoh `GoalRejected` dengan anggaran aktif
    - Jalankan juga 75 tes `test_agent_planner.py` tanpa mengubahnya.
    - _Requirements: 9.7_
  - [ ]* 11.8 Tambah catatan anggaran waktu
    - Di `docs/architecture.md` dan baris Kiro di `docs/catatan-ai.md` dengan "Diperiksa oleh" `_isi_`.
    - _Requirements: 10.2, 10.4_

- [ ]* 12. Checkpoint 3: regresi Paket B
  - Jalankan seluruh suite dengan dan tanpa DB. Pastikan diff Paket B hanya menyentuh `planner.py`, `test_planner_budget.py`, dan dokumen.
  - Commit lokal hanya setelah Haikal menyetujui. Jangan push.
  - _Requirements: 8.7, 9.8, 10.5_

## Notes

- Tugas bertanda `*` opsional. Paket B seluruhnya opsional dan bergantung pada K6.
- Semua tes property memakai pytest dengan enumerasi lengkap atau `random.Random(seed)`. Hypothesis hanya dipakai bila K8 diubah dan P4 setuju mengubah `requirements-dev.txt`.
- Semua uji memakai database tes lokal. Jangan menjalankan seed atau tes ke database bersama, Supabase, atau Railway.
- Video direkam 30 Desember. Bila Paket A tidak selesai dan di-review sebelum code freeze 29 Desember, tunda sampai sesudah penjurian, supaya video tetap sama dengan `main`.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2.1", "3.1"] },
    { "id": 2, "tasks": ["2.2", "2.3", "3.2", "4.1"] },
    { "id": 3, "tasks": ["2.4", "3.3", "4.2"] },
    { "id": 4, "tasks": ["2.5", "3.4", "4.3"] },
    { "id": 5, "tasks": ["2.6", "5.1"] },
    { "id": 6, "tasks": ["2.7"] },
    { "id": 7, "tasks": ["5.2"] },
    { "id": 8, "tasks": ["5.3"] },
    { "id": 9, "tasks": ["5.4", "6.1"] },
    { "id": 10, "tasks": ["6.2"] },
    { "id": 11, "tasks": ["6.3"] },
    { "id": 12, "tasks": ["6.4"] },
    { "id": 13, "tasks": ["6.5"] },
    { "id": 14, "tasks": ["7"] },
    { "id": 15, "tasks": ["8.1", "8.5", "9.1", "9.2", "9.3"] },
    { "id": 16, "tasks": ["8.2"] },
    { "id": 17, "tasks": ["8.3"] },
    { "id": 18, "tasks": ["8.4"] },
    { "id": 19, "tasks": ["10"] },
    { "id": 20, "tasks": ["11.1"] },
    { "id": 21, "tasks": ["11.2"] },
    { "id": 22, "tasks": ["11.3"] },
    { "id": 23, "tasks": ["11.4"] },
    { "id": 24, "tasks": ["11.5"] },
    { "id": 25, "tasks": ["11.6"] },
    { "id": 26, "tasks": ["11.7"] },
    { "id": 27, "tasks": ["11.8"] },
    { "id": 28, "tasks": ["12"] }
  ]
}
```
