# Requirements Document

## Introduction

### Tujuan

Spec ini menambah dua pemeriksaan tanggal panen di graf agen supaya petak yang tanggal perkiraan panennya sudah lewat tidak sampai ke pengiriman penawaran tanpa verifikasi. Spec ini juga memuat rancangan anggaran waktu Gemini global sebagai paket terpisah yang bisa dipasang atau ditunda sendiri.

Perubahannya kecil dan inkremental di atas `main`. Model double logistic, interval kepercayaan, parameter kalibrasi, kapasitas armada, seed, frontend, dan file P4 tidak diubah. Implementasi Sesi 2 (`feat/p1-day1-*`) hanya dipakai sebagai referensi desain dan tidak di-merge, di-cherry-pick, atau di-rebase.

### Baseline

- `main` = `origin/main` = `7a34449` (merge PR #14), diperiksa 28 Desember 2026. Working tree bersih.
- Uji lokal `main` pada 28 Desember: 187 lulus dengan PostgreSQL 17.12 + PostGIS 3.7, serta 131 lulus dan 56 dilewati tanpa database.

### Temuan terverifikasi

Kedua kasus direproduksi ulang di sesi ini dengan `FakeRepo`, checkpoint di memori, planner deterministik, dan `BuyerFlow` tiruan yang hanya mencatat panggilan. Tidak ada database, Gemini, OSRM, atau Telegram yang dipakai.

| Kasus | Petak | Panen (model) | Draf dibuat | Disetujui | Hasil di `main` |
| --- | --- | --- | --- | --- | --- |
| A | BRB-WNS-05 | 30 Des 2026 ±1,0 | 2 Jan 2027 (lewat 3 hari) | 2 Jan 2027 | `waiting_gate_1` dengan 8 alokasi, lalu `dispatch_offers` dipanggil dengan 8 alokasi |
| B | BRB-WNS-01 | 11 Jan 2027 ±1,5 | 10 Jan 2027 (1 hari lagi) | 17 Jan 2027 (lewat 6 hari) | `dispatch_offers` dipanggil dengan 8 alokasi |

Pada probe yang sama, untuk sisa hari −3, −1, 0, 1, 2, 3, dan 4, petak BRB-WNS-05 selalu sampai ke `dispatch_offers`. Pilihan otomatis pada 26 Januari 2027, saat semua petak andal sudah lewat panen, juga sampai ke `dispatch_offers` (BRB-WNS-04, lewat 2 hari).

### Perlindungan yang sudah ada dan celahnya

- `graph.py`: `_after_prediction` hanya memeriksa `is_reliable`. `approval_gate_1` tidak memeriksa tanggal. `_after_gate_1` mengirim semua status selain `cancelled` ke `dispatch_offers`.
- `planner.py`: `_nearest_harvest` menaruh petak yang panennya lewat di urutan terakhir dan petak dengan sisa kurang dari 3 hari (`MIN_LEAD_DAYS`) sebelum itu. Aturan ini hanya berlaku untuk pilihan otomatis, bukan untuk petak yang dipilih operator.
- `routes_agent.approve_gate_1`: memeriksa status, interrupt yang menunggu, dan edit alokasi. Tidak memeriksa tanggal.
- `offers/service.py`: `create_offers` idempoten (`ON CONFLICT DO NOTHING`) dan menyalin `harvest_date` ke penawaran tanpa memeriksanya. `record_reply` hanya memeriksa penawaran tertutup dan kedaluwarsa (72 jam).
- Frontend: `HarvestWindow.tsx` menampilkan catatan kuning di Gate 1 bila sisa hari kurang dari 3 atau sudah lewat. Catatan ini dihitung dari jam peramban, hanya peringatan, dan tidak tercatat di backend.
- Tes: `test_agent_graph.py` memakai jam tetap 25 Desember 2026. `test_agent_api.py` memakai jam sistem dengan petak BRB-WNS-01, sehingga akan bergantung pada tanggal begitu validasi tanggal dipasang.

### Empat hal yang dibedakan

| Hal | Yang diketahui sistem | Komponen | Diubah spec ini |
| --- | --- | --- | --- |
| Ketidakpastian statistik | Lebar interval 95% tanggal panen | `ndvi_forecast.py`, guardrail ±3 hari | Tidak |
| Kelayakan waktu jual | Sisa hari dari Hari_Ini_WIB ke tanggal perkiraan panen | Validasi_Pertama dan Validasi_Kedua (baru) | Ya |
| Masa berlaku penawaran | `expires_at` = waktu kirim + 72 jam | `offers/service.py` (P4) | Tidak |
| Ketersediaan aktual hasil panen | Tidak ada data. Hanya bisa dipastikan lewat cek lapangan | Tiket verifikasi | Hanya teks tiket |

Tanggal perkiraan yang sudah lewat tidak berarti bawang sudah dipanen atau terjual. Spec ini hanya menyatakan bahwa statusnya belum diketahui dan perlu dicek.

### Ruang lingkup

- Paket A (wajib bila keputusan K1 disetujui): fungsi murni Penilai_Waktu_Jual, Validasi_Pertama, Validasi_Kedua, jam yang dapat disuntik untuk tes API, tes regresi, dan pembaruan dokumen.
- Paket B (opsional, independen): Anggaran_Waktu_Planner global untuk semua model Gemini, pemanggilan tool, dan retry.

### Di luar ruang lingkup

- Mengubah model, interval, kalibrasi, optimizer, kapasitas armada, atau seed.
- Aturan data kedaluwarsa 15 hari dari Sesi 2. Observasi terakhir seed adalah 26 Desember 2026 (BRB-BLK-11/12: 21 Desember), jadi aturan itu akan menahan semua petak sesudah sekitar 10 Januari 2027.
- Pemeriksaan tanggal di Gate 2, di portal pembeli, atau pada masa berlaku penawaran.
- Jalur override oleh pengurus, karena butuh perubahan frontend P3.
- Status run baru atau kode galat baru.

### Batas kepemilikan

- Boleh diubah (P1): `backend/app/agent/graph.py`, `backend/app/agent/state.py`, `backend/app/agent/planner.py` (Paket B saja), file baru `backend/app/quant/sale_window.py`, tes P1 (`test_agent_graph.py`, `test_agent_api.py`, `test_agent_planner.py`, file tes baru).
- Perlu koordinasi P4: `docs/api-contract.md`, `docs/architecture.md`, `docs/demo-script.md`, `docs/catatan-ai.md`, `backend/app/config.py` (bila Paket B memakai variabel env).
- Tidak boleh diubah: `frontend/`, `backend/app/offers/`, `buyer_flow.py`, `routes_offers.py`, `routes_webhook.py`, `ndvi_forecast.py`, `optimizer.py`, `db/`.

### Keputusan tim

Acceptance criteria di bawah ditulis memakai opsi yang direkomendasikan. Tim memutuskan K1–K8 pada 28 Desember 2026. Keputusan K1–K5 dan K8 sama dengan rekomendasi, jadi kriteria di kolom "Kriteria terdampak" tidak diubah. K6 dan K7 ditunda, sehingga Paket B (Requirement 9) tidak dikerjakan di sesi ini.

| Kode | Pertanyaan | Rekomendasi | Alternatif | Kriteria terdampak | Keputusan final (28 Des 2026) |
| --- | --- | --- | --- | --- | --- |
| K1 | Apa yang terjadi bila tanggal perkiraan panen sudah lewat? | Tahan dengan tiket verifikasi | Peringatan saja; tolak dengan galat API; override pengurus | 1.2, 2.2, 3.2, 4.x | Sesuai rekomendasi: petak dengan tanggal perkiraan panen sudah lewat (d < 0) ditahan dengan tiket verifikasi lapangan |
| K2 | Apa yang terjadi bila panen 0–2 hari lagi? | Peringatan, tetap lanjut | Tahan | 1.3, 2.3 | Sesuai rekomendasi: tetap diproses dengan peringatan |
| K3 | "Lewat" diukur dari titik estimasi atau seluruh rentang? | Titik estimasi (`harvest_date`) | Seluruh rentang lewat (`harvest_date + harvest_window_days` < hari ini) | 1.2 | Sesuai rekomendasi: titik estimasi `harvest_date` dibandingkan dengan Hari_Ini_WIB |
| K4 | Bentuk penahanan di API | Status `rejected_uncertainty`, `action_required` `field_verification` | Nilai `action_required` baru (aditif); status baru (breaking, tidak direkomendasikan) | 4.1, 5.1 | Sesuai rekomendasi: status `rejected_uncertainty` dan `action_required` `field_verification` yang sudah ada |
| K5 | Apakah Gate 2 juga diperiksa ulang? | Tidak | Ya | 6.7 | Sesuai rekomendasi: Gate 2 tanpa validasi tanggal |
| K6 | Paket B dikerjakan sebelum code freeze 29 Des? | Hanya bila Paket A sudah hijau dan P4 setuju | Tunda | 9.x | Ditunda. Paket B (tugas 11–12) tidak dikerjakan di sesi ini |
| K7 | Nilai Anggaran_Waktu_Planner | 30 detik | 40 detik atau nilai lain | 9.1 | Ditunda bersama Paket B. Tidak diterapkan di sesi ini |
| K8 | Tambah Hypothesis ke `requirements-dev.txt` untuk tes property? | Tidak sebelum code freeze. Pakai pytest dengan enumerasi dan `random.Random(seed)` | Tambah Hypothesis (perlu persetujuan P4 karena mengubah dependensi CI) | Tidak ada, hanya cara pengujian | Sesuai rekomendasi: tanpa Hypothesis atau dependensi baru |

### Risiko

- Video direkam 30 Desember dan harus sama dengan versi di `main`. Perubahan yang masuk sesudah perekaman membuat video berbeda dari `main`, jadi Paket A dan Paket B harus masuk sebelum code freeze 29 Desember atau ditunda sampai sesudah penjurian.
- Petak BRB-WNS-01 (dipakai di poster dan proposal) akan ditahan bila dipilih langsung sesudah 11 Januari 2027. Pilihan otomatis tidak terdampak sampai 21 Januari 2027 karena selalu memilih petak dengan sisa paling sedikit 3 hari.
- Tes API yang memakai jam sistem akan gagal sesudah 11 Januari 2027 bila tanggalnya tidak disematkan.

## Glossary

- **Agen_Graf**: StateGraph LangGraph yang dirakit `build_agent_graph` di `backend/app/agent/graph.py`.
- **API_Agen**: endpoint di `backend/app/api/routes_agent.py`.
- **Jam_Agen**: fungsi `clock` yang diberikan ke `build_agent_graph`. Bila tidak diberikan, `now_wib` dari `app.clock`.
- **Hari_Ini_WIB**: tanggal kalender hasil Jam_Agen setelah diubah ke zona WIB.
- **Sisa_Hari_Panen**: `forecast.harvest_date` dikurangi Hari_Ini_WIB, dalam hari kalender. Nilai negatif berarti tanggal perkiraan sudah lewat.
- **Rentang_Perkiraan**: `harvest_date` ± `harvest_window_days`.
- **Waktu_Balas_Pembeli**: 3 hari, nilai `MIN_LEAD_DAYS` di `planner.py`, sejalan dengan `OFFER_TTL_HOURS` 72.
- **Penilai_Waktu_Jual**: fungsi murni baru di `backend/app/quant/sale_window.py` yang mengubah tanggal panen, lebar rentang, Hari_Ini_WIB, dan Waktu_Balas_Pembeli menjadi Keputusan_Waktu_Jual.
- **Keputusan_Waktu_Jual**: salah satu dari `proceed`, `warn`, atau `hold`.
- **Validasi_Pertama**: pemanggilan Penilai_Waktu_Jual di node `predict_harvest_stats`, sebelum `match_buyers_and_route`.
- **Validasi_Kedua**: pemanggilan Penilai_Waktu_Jual di node `approval_gate_1` setelah keputusan `approve`, sebelum `dispatch_offers`.
- **Penahanan_Waktu**: akhir run karena Keputusan_Waktu_Jual `hold`: status `rejected_uncertainty`, `uncertainty_alert` berisi alasan waktu, `allocations` kosong, dan `route_geojson` null.
- **Guardrail_Statistik**: perilaku `main` yang sudah ada untuk `forecast` null atau `is_reliable` false, di node `uncertainty_guardrail`.
- **Efek_Samping_Penawaran**: baris `offer_rounds` dan `offers` serta notifikasi Telegram. Semuanya hanya dibuat oleh `BuyerFlow.dispatch_offers` milik P4.
- **Kontrak_API**: `docs/api-contract.md` dan `frontend/src/types/contract.ts`.
- **RUN_KEYS**: sebelas kunci respons run yang diuji di `test_agent_api.py`.
- **Tes_API**: `backend/tests/test_agent_api.py`, yang menjalankan `app.main` asli dengan PostgreSQL.
- **Masa_Penjurian**: 28 Desember 2026 sampai 19 Januari 2027.
- **Planner**: kelas `Planner` di `backend/app/agent/planner.py` beserta `GeminiPlanner` dan planner deterministiknya.
- **Anggaran_Waktu_Planner**: satu batas waktu total untuk semua model Gemini, pemanggilan tool, dan retry dalam satu pemanggilan `Planner.plan`.
- **Batas_Waktu_Panggilan**: batas waktu satu panggilan `generate_content`.
- **Jam_Monotonik**: fungsi waktu monotonik yang dapat disuntik ke Planner, bawaannya `time.monotonic`.
- **Perubahan_P1**: seluruh perubahan kode, tes, dan dokumen dari spec ini.
- **Alur_Kerja_P1**: tindakan P1 selama mengerjakan spec ini, termasuk perintah Git.

## Requirements

### Requirement 1: Penilaian waktu jual

**User Story:** Sebagai pengurus koperasi, saya ingin sistem menilai apakah tanggal perkiraan panen masih layak untuk dicarikan pembeli, supaya penawaran tidak memuat tanggal yang sudah lewat.

#### Acceptance Criteria

1. THE Penilai_Waktu_Jual SHALL menghitung Sisa_Hari_Panen sebagai selisih hari kalender antara `harvest_date` dan Hari_Ini_WIB.
2. IF Sisa_Hari_Panen kurang dari 0, THEN THE Penilai_Waktu_Jual SHALL mengembalikan Keputusan_Waktu_Jual `hold`.
3. WHEN Sisa_Hari_Panen paling sedikit 0 dan kurang dari Waktu_Balas_Pembeli, THE Penilai_Waktu_Jual SHALL mengembalikan Keputusan_Waktu_Jual `warn`.
4. WHEN Sisa_Hari_Panen paling sedikit Waktu_Balas_Pembeli, THE Penilai_Waktu_Jual SHALL mengembalikan Keputusan_Waktu_Jual `proceed`.
5. THE Penilai_Waktu_Jual SHALL menandai bahwa Rentang_Perkiraan mencakup Hari_Ini_WIB tepat ketika Sisa_Hari_Panen dikurangi `harvest_window_days` paling besar 0 dan Sisa_Hari_Panen ditambah `harvest_window_days` paling sedikit 0.
6. THE Penilai_Waktu_Jual SHALL menentukan Hari_Ini_WIB dengan mengubah waktu dari Jam_Agen ke zona WIB sebelum mengambil tanggalnya.
7. THE Penilai_Waktu_Jual SHALL mengembalikan hasil yang sama untuk masukan yang sama tanpa membaca jam sistem, database, atau jaringan.
8. IF `harvest_window_days` negatif atau bukan bilangan hingga, Waktu_Balas_Pembeli kurang dari 1, atau waktu dari Jam_Agen tidak memiliki zona waktu, THEN THE Penilai_Waktu_Jual SHALL menolak masukan dengan `ValueError`.

### Requirement 2: Validasi pertama sebelum alokasi pembeli

**User Story:** Sebagai pengurus koperasi, saya ingin agen berhenti sebelum menghitung alokasi bila tanggal perkiraan panen sudah lewat, supaya saya tidak diminta menyetujui penawaran yang tanggalnya sudah tidak berlaku.

#### Acceptance Criteria

1. WHEN `predict_harvest_stats` menghasilkan `forecast` dengan `is_reliable` true, THE Agen_Graf SHALL menjalankan Validasi_Pertama dengan Hari_Ini_WIB dari Jam_Agen sebelum `match_buyers_and_route`.
2. IF Validasi_Pertama mengembalikan `hold`, THEN THE Agen_Graf SHALL mengakhiri run dengan Penahanan_Waktu tanpa menjalankan `match_buyers_and_route` dan tanpa berhenti di Gate 1.
3. WHEN Validasi_Pertama mengembalikan `warn`, THE Agen_Graf SHALL menulis entri `predict_harvest_stats` berstatus `warning` yang menyebut Sisa_Hari_Panen dan Waktu_Balas_Pembeli, lalu melanjutkan ke `match_buyers_and_route`.
4. WHEN Validasi_Pertama mengembalikan `proceed`, THE Agen_Graf SHALL menulis entri `predict_harvest_stats` dengan status `ok` dan teks yang sama dengan `main` `7a34449`.
5. IF `forecast` null atau `is_reliable` false, THEN THE Agen_Graf SHALL menjalankan Guardrail_Statistik dengan status, alasan, checklist, dan `ticket_code` yang sama dengan `main` `7a34449`, berapa pun Sisa_Hari_Panen.
6. THE Agen_Graf SHALL menyimpan hasil Validasi_Pertama di kunci state internal yang tidak termasuk RUN_KEYS.

### Requirement 3: Validasi kedua sebelum pengiriman penawaran

**User Story:** Sebagai pengurus koperasi, saya ingin tanggal panen diperiksa ulang saat saya menyetujui Gate 1, supaya draf yang lama menunggu tidak mengirim penawaran untuk panen yang sudah lewat.

#### Acceptance Criteria

1. WHEN admin menyetujui Gate 1, THE Agen_Graf SHALL menjalankan Validasi_Kedua memakai `forecast` di state dan Hari_Ini_WIB saat persetujuan diproses, sebelum `dispatch_offers`.
2. IF Validasi_Kedua mengembalikan `hold`, THEN THE Agen_Graf SHALL mengakhiri run dengan Penahanan_Waktu tanpa menjalankan `dispatch_offers`.
3. WHEN Validasi_Kedua mengembalikan `warn` atau `proceed`, THE Agen_Graf SHALL menerapkan edit Gate 1 dan melanjutkan ke `dispatch_offers` seperti `main` `7a34449`.
4. WHEN admin menolak Gate 1, THE Agen_Graf SHALL mengakhiri run dengan status `cancelled` seperti `main` `7a34449`, berapa pun Sisa_Hari_Panen.
5. WHEN persetujuan Gate 1 diproses oleh instance graf baru yang memakai checkpoint dari instance sebelum restart, THE Agen_Graf SHALL menjalankan Validasi_Kedua dengan Hari_Ini_WIB saat persetujuan diproses.
6. WHEN persetujuan Gate 1 diproses untuk checkpoint yang dibuat sebelum Perubahan_P1 dipasang, THE Agen_Graf SHALL menjalankan Validasi_Kedua.
7. THE Agen_Graf SHALL menjalankan `dispatch_offers` hanya bila keputusan Gate 1 `approve`, sisa alokasi setelah edit tidak kosong, dan Validasi_Kedua tidak mengembalikan `hold`.
8. IF `forecast` atau `forecast.harvest_date` tidak ada di state saat Gate 1 disetujui, THEN THE Agen_Graf SHALL mengakhiri run dengan Penahanan_Waktu tanpa menjalankan `dispatch_offers`.

### Requirement 4: Isi penahanan dan pembedaan alasan

**User Story:** Sebagai pengurus koperasi, saya ingin alasan penahanan menjelaskan masalah tanggal secara jujur dan berbeda dari masalah data berawan, supaya saya tahu apa yang harus dicek di lapangan.

#### Acceptance Criteria

1. THE Agen_Graf SHALL mengisi `uncertainty_alert` Penahanan_Waktu dengan `reason`, `action_required` `field_verification`, `ticket_code`, dan `checklist` dari template di kode.
2. THE Agen_Graf SHALL menulis `reason` Penahanan_Waktu yang menyebut kode petak, tanggal perkiraan panen, Hari_Ini_WIB, dan jumlah hari sejak tanggal perkiraan.
3. THE Agen_Graf SHALL menulis `reason` dan `checklist` Penahanan_Waktu yang menyatakan status panen sebenarnya belum diketahui, tanpa menyatakan bahwa hasil panen sudah dipanen atau sudah terjual.
4. THE Agen_Graf SHALL membuat `ticket_code` Penahanan_Waktu berformat `VER-YYYYMMDD-NNN` dari Hari_Ini_WIB dan dua digit terakhir kode petak.
5. THE Agen_Graf SHALL menulis `reason` Penahanan_Waktu yang tidak menyebut lebar interval atau derau sebagai penyebab.
6. WHEN Penahanan_Waktu terjadi di Validasi_Pertama, THE Agen_Graf SHALL menulis entri `predict_harvest_stats` berstatus `warning` yang menyatakan penawaran ditahan.
7. WHEN Penahanan_Waktu terjadi di Validasi_Kedua, THE Agen_Graf SHALL menulis entri `dispatch_offers_gate_1` berstatus `warning` yang menyatakan persetujuan diterima tetapi penawaran tidak dikirim.
8. THE Agen_Graf SHALL memakai hanya nama step `trace_logs` yang sudah ada di Kontrak_API.

### Requirement 5: Kompatibilitas kontrak API dan frontend

**User Story:** Sebagai P3 pemilik dashboard, saya ingin penahanan baru memakai bentuk respons yang sudah ada, supaya dashboard tidak perlu diubah sebelum code freeze.

#### Acceptance Criteria

1. THE API_Agen SHALL memakai hanya tujuh nilai status run yang sudah ada di Kontrak_API.
2. THE API_Agen SHALL mengirim respons run dengan kunci RUN_KEYS dan kunci `forecast` yang sama dengan `main` `7a34449`.
3. WHEN Penahanan_Waktu terjadi di Validasi_Kedua, THE API_Agen SHALL membalas `POST /api/agent/runs/{run_id}/approve-gate-1` dengan HTTP 200, `status` `rejected_uncertainty`, `offers_dispatched` 0, `offers` kosong, serta `buyer_portal_url` dan `dispatched_at` bernilai null.
4. WHEN Penahanan_Waktu terjadi di Validasi_Pertama, THE API_Agen SHALL membalas `POST /api/agent/runs` dengan HTTP 200 dan `status` `rejected_uncertainty`.
5. WHILE run berstatus `rejected_uncertainty` karena Penahanan_Waktu, THE API_Agen SHALL membalas permintaan Gate 1 dan Gate 2 dengan HTTP 409 `INVALID_STATE_TRANSITION`.
6. THE Perubahan_P1 SHALL tidak menambah kode galat, status run, atau kunci respons baru.
7. THE Perubahan_P1 SHALL tidak mengubah file di `frontend/`.

### Requirement 6: Gerbang persetujuan dan efek samping

**User Story:** Sebagai pengurus koperasi, saya ingin dua gerbang persetujuan tetap bekerja seperti sekarang, supaya validasi baru tidak membuka jalan pintas atau mengirim penawaran ganda.

#### Acceptance Criteria

1. THE Agen_Graf SHALL memakai tepat tiga `interrupt()`: `gate_1`, `wait_for_buyers`, dan `gate_2`.
2. THE API_Agen SHALL melanjutkan gerbang dengan `Command(resume={interrupt_id: payload})`.
3. IF Penahanan_Waktu terjadi, THEN THE Agen_Graf SHALL tidak membuat baris `offer_rounds` atau `offers` untuk run itu.
4. IF Penahanan_Waktu terjadi, THEN THE Agen_Graf SHALL tidak memanggil `TelegramNotifier.send_offer` untuk run itu.
5. WHEN Gate 1 disetujui untuk kedua kalinya pada run yang sama, THE API_Agen SHALL membalas HTTP 409 tanpa menambah baris `offers`.
6. THE Perubahan_P1 SHALL tidak mengubah `backend/app/agent/buyer_flow.py`, `backend/app/offers/`, `backend/app/api/routes_offers.py`, dan `backend/app/api/routes_webhook.py`.
7. THE Agen_Graf SHALL menjalankan Gate 2 tanpa Penilai_Waktu_Jual.
8. THE Perubahan_P1 SHALL mempertahankan masa berlaku penawaran 72 jam dan aturan `OFFER_EXPIRED`.

### Requirement 7: Waktu yang dapat disuntik

**User Story:** Sebagai P1, saya ingin semua keputusan tanggal memakai jam yang bisa diganti di tes, supaya hasil tes tidak bergantung pada hari CI dijalankan.

#### Acceptance Criteria

1. THE Agen_Graf SHALL mengambil Hari_Ini_WIB untuk Validasi_Pertama dan Validasi_Kedua dari Jam_Agen yang sama dengan jam `trace_logs` dan `ticket_code`.
2. WHERE `build_agent_graph` dipanggil tanpa argumen `clock`, THE Agen_Graf SHALL memanggil `now_wib` lewat nama modul `app.agent.graph` pada setiap pembacaan jam, sehingga tes dapat menggantinya dengan `monkeypatch`.
3. THE Tes_API SHALL menjalankan alur dengan Hari_Ini_WIB tetap 28 Desember 2026.
4. WHEN Jam_Agen menunjukkan 23.59 WIB lalu 00.00 WIB hari berikutnya, THE Penilai_Waktu_Jual SHALL memakai tanggal WIB masing-masing.
5. WHEN Jam_Agen mengembalikan waktu berzona selain WIB, THE Penilai_Waktu_Jual SHALL memakai tanggal setelah waktu itu diubah ke WIB.

### Requirement 8: Regresi angka, data, dan demo

**User Story:** Sebagai tim, kami ingin angka yang sudah dikunci dan skenario demo tetap sama, supaya poster, proposal, dan video tidak perlu diubah.

#### Acceptance Criteria

1. THE Perubahan_P1 SHALL tidak mengubah `backend/app/quant/ndvi_forecast.py`, `backend/app/quant/optimizer.py`, `db/seed.sql`, dan `backend/tests/seed_replica.py`.
2. WHEN Validasi_Pertama mengembalikan `proceed` atau `warn`, THE Agen_Graf SHALL menghasilkan `forecast`, `allocations`, `route_geojson`, dan `logistics` yang identik dengan `main` `7a34449` untuk masukan dan jam yang sama.
3. THE Agen_Graf SHALL tetap memakai kapasitas armada 2.500 kg dalam alokasi.
4. THE Agen_Graf SHALL tetap menahan BRB-BLK-11 dan BRB-BLK-12 dengan Guardrail_Statistik.
5. WHEN tujuan tidak menyebut petak, THE Agen_Graf SHALL mencapai `waiting_gate_1` untuk setiap Hari_Ini_WIB dari 28 Desember 2026 sampai 19 Januari 2027.
6. THE Perubahan_P1 SHALL mempertahankan semua assertion tes yang sudah ada, dengan satu-satunya perubahan berupa penyematan Hari_Ini_WIB di `test_agent_api.py`.
7. THE Perubahan_P1 SHALL lulus seluruh tes backend dengan dan tanpa `TEST_DATABASE_URL`.

### Requirement 9: Anggaran waktu planner global (Paket B, opsional)

**User Story:** Sebagai pengurus koperasi, saya ingin agen berhenti menunggu Gemini setelah batas waktu yang jelas, supaya saya tidak menunggu lama saat layanan Gemini lambat atau putus.

#### Acceptance Criteria

1. WHERE Paket B dipasang, THE Planner SHALL memakai satu Anggaran_Waktu_Planner sebesar 30 detik untuk semua model Gemini, pemanggilan tool, jeda retry, dan retry dalam satu pemanggilan `Planner.plan`.
2. WHERE Paket B dipasang, THE Planner SHALL memberi setiap panggilan `generate_content` Batas_Waktu_Panggilan sebesar nilai terkecil dari `gemini_timeout_seconds` dan sisa Anggaran_Waktu_Planner.
3. WHERE Paket B dipasang, IF sisa Anggaran_Waktu_Planner kurang dari 1 detik, THEN THE Planner SHALL tidak memulai panggilan, retry, atau model cadangan baru dan beralih ke planner deterministik.
4. WHERE Paket B dipasang, WHEN Anggaran_Waktu_Planner habis, THE Planner SHALL mengisi `fallback_reason` dengan teks template yang menyebut anggaran waktu, tanpa teks exception.
5. WHERE Paket B dipasang, THE Planner SHALL mengukur Anggaran_Waktu_Planner dengan Jam_Monotonik yang dapat disuntik.
6. WHERE Paket B dipasang, WHILE semua panggilan Gemini selesai sebelum Anggaran_Waktu_Planner habis, THE Planner SHALL menghasilkan Plan yang sama dengan `main` `7a34449`.
7. WHERE Paket B dipasang, WHEN Gemini atau pemeriksaan tujuan menolak tujuan, THE Planner SHALL tetap meneruskan `GoalRejected`.
8. THE Perubahan_P1 SHALL memisahkan Paket B dari Paket A sehingga masing-masing dapat dipasang dan dibatalkan sendiri.

### Requirement 10: Dokumentasi dan alur kerja

**User Story:** Sebagai anggota tim, saya ingin dokumen dan catatan AI mencerminkan perilaku baru, supaya P3, P4, dan juri membaca keterangan yang sama dengan kode.

#### Acceptance Criteria

1. THE Perubahan_P1 SHALL memperbarui baris `rejected_uncertainty` di `docs/api-contract.md` agar mencakup Penahanan_Waktu.
2. THE Perubahan_P1 SHALL memperbarui docstring `graph.py` dan diagram alur di `docs/architecture.md` agar menunjukkan Validasi_Pertama dan Validasi_Kedua.
3. THE Perubahan_P1 SHALL memperbarui catatan BRB-WNS-01 di `docs/demo-script.md` agar menyebut bahwa petak itu ditahan bila dipilih langsung sesudah 11 Januari 2027.
4. THE Perubahan_P1 SHALL menambah baris Kiro 28 Desember 2026 di `docs/catatan-ai.md` dengan kolom "Diperiksa oleh" bernilai `_isi_`.
5. THE Alur_Kerja_P1 SHALL tidak melakukan push, merge, cherry-pick, rebase, atau penghapusan branch.
6. THE Alur_Kerja_P1 SHALL tidak mengubah database produksi, Railway, atau konfigurasi Telegram, dan tidak mengirim pesan Telegram.
7. THE Alur_Kerja_P1 SHALL mengerjakan Paket A dan Paket B di branch lokal terpisah yang dibuat dari `main`.
