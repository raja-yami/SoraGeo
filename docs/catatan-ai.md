# Catatan Pemakaian Alat AI

Bahan untuk mengisi Surat Pernyataan Orisinalitas. Guidebook meminta alat dan bagian karya yang memakainya disebutkan. Pemakaian yang tidak dideklarasikan berujung diskualifikasi, jadi isi pada hari yang sama.

| Tanggal | Anggota | Alat | Bagian karya | Dipakai untuk | Diperiksa oleh |
| --- | --- | --- | --- | --- | --- |
| 24–25 Des 2026 | P4 | Claude Code (Claude) | `backend/app/offers/`, `backend/app/agent/buyer_flow.py`, `backend/app/api/routes_offers.py`, `routes_webhook.py`, `db/offers.sql` | Menulis kode, pengujian, dan perbaikan bug | _isi_ |
| 24–25 Des 2026 | P4 | Claude Code (Claude) | `backend/app/config.py`, `db.py`, `main.py`, `errors.py`, `Dockerfile`, CI, `backend/scripts/` | Menulis kode dan konfigurasi | _isi_ |
| 25 Des 2026 | P4 | Claude Code (Claude) | Seluruh `frontend/src/components/` dan `frontend/src/app/`. `MapView.tsx` buatan tim, diubah | Merancang antarmuka dan menulis kode | _isi_ |
| 25 Des 2026 | P4 | Claude Code (Claude) | Posisi dan luas 12 petak contoh, README, `docs/` | Memperbaiki data contoh dan menulis dokumentasi | _isi_ |
| 25 Des 2026 | P4 | Claude Code (Claude) | `db/schema.sql` dan `db/seed.sql` buatan tim, diubah. Deploy ke Neon, Railway, dan Vercel | Menggabungkan pekerjaan tim, membetulkan data petak, memberi tanda data simulasi, dan menyiapkan layanan | _isi_ |
| 25 Des 2026 | P4 | Gemini Helium | `backend/app/`, `db/offers.sql`, `frontend/src/`, CI, `docs/` | Meninjau kode tanpa mengubah berkas. Temuannya diperiksa dan diperbaiki lewat Claude Code | _isi_ |
| 25 Des 2026 | P1 | Kiro (Claude Opus 5.5) | `.kiro/steering/sora-architecture.md`, `backend/app/quant/`, `backend/app/geo/`, `backend/app/agent/{prompts,tools,planner,run_store,graph}.py`, `backend/app/api/{routes_geo,routes_agent}.py`, `backend/app/clock.py`, `backend/app/main.py`, `backend/tests/test_{quant,routes_geo,agent_planner,agent_graph,agent_api}.py`, `backend/tests/seed_replica.py` | Menulis kode, integrasi `BuyerFlow` P4, modul kuantitatif, pengujian, dan dokumentasi steering | Haikal |
| 25 Des 2026 | P4 | Claude Code (Claude) | `frontend/src/components/ApprovalGate1.tsx`, `backend/app/geo/repository.py`, `backend/app/agent/graph.py`, `backend/tests/seed_replica.py`, `docs/`, `.github/workflows/` | Menyambungkan dashboard ke agen asli, memberi tanda NDVI simulasi, pengujian, dan deploy | _isi_ |
| 26 Des 2026 | P4 | Claude Code (Claude) | `backend/app/agent/planner.py`, `backend/app/config.py`, `backend/tests/test_agent_planner.py` | Menambah model Gemini cadangan dan mengganti model bawaan yang tidak menjawab | _isi_ |
| 26 Des 2026 | P4 | Claude Code (Claude) | `db/seed.sql`, `backend/tests/`, `docs/`, `frontend/src/components/Dashboard.tsx` | Memberi tanda data contoh pada harga acuan yang semula tertulis dari PIHPS | _isi_ |
| 26 Des 2026 | P4 | Claude Code (Claude) | Draf proposal, diagram di `docs/images/` (`arsitektur.png`, `alur.png`, `skema.png`), `docs/architecture.md`, `docs/demo-script.md` | Menulis draf, mencari dan memeriksa sumber pustaka, membuat diagram, dan menyusun skenario video | _isi_ |
| 26 Des 2026 | P4 | Claude Code (Claude) | `docs/`, `README.md`, teks NDVI di `frontend/src/app/layout.tsx`, `Dashboard.tsx`, `AgentInput.tsx`, `MapView.tsx`, Surat Orisinalitas | Menguji alur di situs online, menulis langkah pemulihan, memperjelas bahwa NDVI masih simulasi, dan menyusun draf surat | _isi_ |
| 27 Des 2026 | P4 | Claude Code (Claude) | `backend/app/quant/ndvi_forecast.py`, `backend/scripts/ingest_ndvi.py`, `calibrate_ndvi_template.py`, `backend/app/api/routes_geo.py`, `db/seed.sql` (bagian P1 dan P2) | Mengganti model panen, mengukur bentuk kurva dari citra Sentinel-2, menguji balik model, dan memindahkan petak contoh ke lahan sawah | _isi_ |
| 27 Des 2026 | P4 | Claude Code (Claude) | `backend/app/agent/{planner,prompts,tools,run_store}.py`, `backend/app/api/routes_agent.py` (bagian P1) | Memperbaiki prompt Gemini, menolak tujuan yang tidak bisa dikerjakan, dan menulis pengujian | _isi_ |
| 27 Des 2026 | P4 | Claude Code (Claude) | `backend/app/quant/optimizer.py`, `backend/scripts/fetch_osm_buyers.py` (bagian P2) | Mencari acuan muatan truk, mengubah kapasitas armada, dan mengambil calon pembeli dari OpenStreetMap | _isi_ |
| 27 Des 2026 | P4 | Claude Code (Claude) | `frontend/src/components/NdviChart.tsx`, `ApprovalGate1.tsx`, `AgentInput.tsx`, `MapView.tsx`, `HarvestWindow.tsx`, `frontend/src/lib/` (bagian P3) | Membuat grafik NDVI, mengubah arti warna petak, dan merapikan Gate 1 | _isi_ |
| 27 Des 2026 | P4 | Claude Code (Claude) | `backend/app/offers/notifier.py`, `backend/app/agent/buyer_flow.py`, `backend/Dockerfile`, `docs/` | Mengirim Telegram bersamaan, membaca alamat pengguna di balik proxy, menguji alur, dan memperbarui dokumen | _isi_ |
| 28 Des 2026 | P4 | Claude Code (Claude) | `db/seed.sql`, `backend/tests/`, `README.md`, `docs/` (data bagian P2) | Menggeser tanggal panen lima petak contoh supaya masih ada yang bisa ditawarkan sampai penjurian selesai, dan menulis pengujiannya | _isi_ |
| 28 Des 2026 | P4 | Claude Code (Claude) | `backend/app/agent/planner.py`, `prompts.py`, `backend/app/config.py`, `backend/tests/` (bagian P1) | Memeriksa ulang pilihan petak Gemini, mencoba ulang saat Gemini penuh, mengganti model cadangan, dan menulis pengujiannya | _isi_ |

Guidebook mencontohkan AI untuk _brainstorming_, dokumentasi, _debugging_, dan _refactoring_. Menulis kode dan antarmuka tidak ada di daftar itu, jadi P4 sudah menanyakannya ke narahubung. Simpan jawabannya di sini: _isi tanggal dan isi jawaban_.

Pada 27 Desember, bagian P1, P2, dan P3 dikerjakan P4 supaya jadwal tidak tertahan. Pemilik bagian itu perlu membacanya, lalu menulis namanya di kolom **Diperiksa oleh**.

Untuk setiap baris, anggota yang memeriksa harus bisa menjelaskan kodenya. Kepemilikan kode bernilai 25% di Tahap Final.
