# Catatan Pemakaian Alat AI

Bahan untuk mengisi Surat Pernyataan Orisinalitas. Guidebook meminta alat dan bagian karya yang memakainya disebutkan. Pemakaian yang tidak dideklarasikan berujung diskualifikasi, jadi isi pada hari yang sama.

| Tanggal | Anggota | Alat | Bagian karya | Dipakai untuk | Diperiksa oleh |
| --- | --- | --- | --- | --- | --- |
| 24–25 Des 2026 | P4 | Claude Code (Claude) | `backend/app/offers/`, `backend/app/agent/buyer_flow.py`, `backend/app/api/routes_offers.py`, `routes_webhook.py`, `db/offers.sql` | Menulis kode, pengujian, dan perbaikan bug | _isi_ |
| 24–25 Des 2026 | P4 | Claude Code (Claude) | `backend/app/config.py`, `db.py`, `main.py`, `errors.py`, `Dockerfile`, CI, `backend/scripts/` | Menulis kode dan konfigurasi | _isi_ |
| 25 Des 2026 | P4 | Claude Code (Claude) | Seluruh `frontend/src/components/` dan `frontend/src/app/`. `MapView.tsx` buatan tim, diubah | Merancang antarmuka dan menulis kode | _isi_ |
| 25 Des 2026 | P4 | Claude Code (Claude) | Posisi dan luas 12 petak contoh, README, `docs/` | Memperbaiki data contoh dan menulis dokumentasi | _isi_ |
| 25 Des 2026 | P4 | Gemini Helium | `backend/app/`, `db/offers.sql`, `frontend/src/`, CI, `docs/` | Meninjau kode tanpa mengubah berkas. Temuannya diperiksa dan diperbaiki lewat Claude Code | _isi_ |
| 25 Des 2026 | P1 | Kiro (Claude Opus 5.5) | `.kiro/steering/sora-architecture.md`, `backend/app/quant/`, `backend/app/geo/`, `backend/app/agent/{prompts,tools,planner,run_store,graph}.py`, `backend/app/api/{routes_geo,routes_agent}.py`, `backend/app/clock.py`, `backend/app/main.py`, `backend/tests/test_{quant,routes_geo,agent_planner,agent_graph,agent_api}.py`, `backend/tests/seed_replica.py` | Menulis kode, integrasi `BuyerFlow` P4, modul kuantitatif, pengujian, dan dokumentasi steering | Haikal |

Guidebook mencontohkan AI untuk _brainstorming_, dokumentasi, _debugging_, dan _refactoring_. Menulis kode dan antarmuka tidak ada di daftar itu, jadi tanyakan ke narahubung sebelum mengumpulkan dan simpan jawabannya.

Untuk setiap baris, anggota yang memeriksa harus bisa menjelaskan kodenya. Kepemilikan kode bernilai 25% di Tahap Final.
