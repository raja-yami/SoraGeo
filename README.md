# Sora (SoraGeo)

Sora membantu koperasi bawang merah di Brebes menjual panen sebelum hari panennya tiba. Agen AI membaca NDVI (indeks kehijauan tanaman) tiap petak, memperkirakan tanggal dan jumlah panen, memilih pembeli di sekitar Brebes sampai Tegal, lalu mengirim penawaran setelah pengurus koperasi menyetujuinya.

Nilai NDVI di purwarupa ini masih simulasi, belum hasil baca satelit.

Dibuat untuk Tech League 2026, cabang Software Development, GDGoC IPB.

- Aplikasi: https://sorageo.vercel.app
- API: https://api-production-36ba19d6.up.railway.app, dokumentasi di [`/docs`](https://api-production-36ba19d6.up.railway.app/docs)
- Video demo: _isi setelah rekam_

![Dashboard saat pengurus memeriksa penawaran](docs/images/gate-1.png)

## Fitur utama

- **Perkiraan panen dengan rentang ketidakpastian.** Tanggal dan jumlah panen selalu tampil bersama batas melesetnya.
- **Penawaran ditahan saat datanya meragukan.** Kalau perkiraan bisa meleset lebih dari 3 hari, agen berhenti dan membuat tiket cek lapangan. Tidak ada pembeli yang dihubungi.
- **Dua persetujuan manusia.** Pengurus menyetujui (dan bisa mengubah) penawaran sebelum dikirim, lalu memeriksa balasan sebelum pesanan dikunci.
- **Halaman balasan untuk pembeli.** Setiap pembeli mendapat tautan sendiri untuk menerima, menawar, atau menolak tanpa membuat akun.
- **Log agen.** Setiap langkah agen tercatat dan terlihat di dashboard.

### Status pengerjaan

| Bagian | Status |
| --- | --- |
| Graf agen, dua persetujuan, dan endpoint `/api/agent/runs` | Selesai, diuji dengan PostgreSQL + PostGIS |
| Perkiraan panen, alokasi pembeli, dan rute kirim | Selesai. Produktivitas dan biaya angkut masih asumsi demo |
| Data petak, NDVI, pembeli, harga, dan endpoint `/api/geo/*` | Selesai. NDVI masih simulasi |
| Penawaran, tautan pembeli, dan balasan | Selesai |
| Dashboard dan halaman pembeli | Selesai, diuji dengan agen asli |
| Gemini untuk memilih petak dan jenis pembeli | Selesai dan aktif di server. Kalau Gemini galat, petak dipilih oleh aturan biasa |
| Notifikasi Telegram | Selesai dan aktif di server, semua pesan masuk ke chat demo tim |
| Data NDVI Sentinel-2 asli | Skripnya jalan (`scripts/ingest_ndvi.py`), tetapi aplikasi sengaja memakai simulasi karena petaknya contoh |

<!-- Perbarui tabel status setiap ada bagian yang selesai. Hapus bagian ini sebelum karya dikumpulkan. -->

## Teknologi

| Lapisan | Alat |
| --- | --- |
| Frontend | Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS 4, MapLibre GL |
| Backend | Python 3.11, FastAPI, psycopg 3 |
| Agen | LangGraph dengan checkpoint di PostgreSQL, Gemini |
| Data dan perhitungan | PostgreSQL + PostGIS (Supabase), NumPy, SciPy, OSRM |
| Notifikasi | Telegram Bot API |
| CI | GitHub Actions |

Alur dan diagram ada di [docs/architecture.md](docs/architecture.md), kontrak API di [docs/api-contract.md](docs/api-contract.md).

```
backend/    API FastAPI, agen, pengujian, dan skrip
frontend/   Dashboard koperasi dan halaman pembeli
db/         Skema dan data awal
docs/       Kontrak API, arsitektur, deploy, skenario demo, catatan AI
```

## Yang perlu dipasang

- Python 3.11
- Node.js 22 atau lebih baru
- PostgreSQL 16 atau lebih baru dengan PostGIS, lokal atau layanan seperti Supabase
- API key Gemini (opsional, untuk pemilihan petak oleh Gemini)
- Bot Telegram (opsional, untuk notifikasi)

## Environment variables

Backend, salin `backend/.env.example` menjadi `backend/.env`:

| Nama | Wajib | Keterangan |
| --- | --- | --- |
| `DATABASE_URL` | Ya | Alamat PostgreSQL. |
| `GEMINI_API_KEY` | Tidak | Kunci dari Google AI Studio. Kosong berarti petak dipilih oleh aturan biasa, bukan Gemini. |
| `GEMINI_MODEL` | Tidak | Model Gemini, dipisah koma dan dicoba berurutan. Bawaannya ada di `backend/.env.example`. |
| `AGENT_RUNS_PER_MINUTE` | Tidak | Batas menjalankan agen per alamat per menit, bawaannya 5. |
| `FRONTEND_ORIGIN` | Ya | URL frontend. Boleh lebih dari satu, dipisah koma. Yang pertama dipakai di tautan pembeli. |
| `OSRM_BASE_URL` | Tidak | Server rute. Bawaannya server publik OSRM. |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_DEMO_CHAT_ID` | Tidak | Kosong berarti notifikasi dilewati. Tautan pembeli tetap ada di dashboard. |
| `OFFER_TTL_HOURS` | Tidak | Batas waktu pembeli menjawab, bawaannya 72 jam. |

Frontend, salin `frontend/.env.example` menjadi `frontend/.env.local`:

| Nama | Wajib | Keterangan |
| --- | --- | --- |
| `NEXT_PUBLIC_API_BASE_URL` | Ya | URL backend. |
| `NEXT_PUBLIC_MAP_STYLE_URL` | Tidak | Style MapLibre. Kosong berarti OpenFreeMap. |

## Menjalankan di komputer sendiri

```bash
# Backend
cd backend
python -m venv .venv
source .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install -r requirements-dev.txt
cp .env.example .env               # lalu isi nilainya
python scripts/init_db.py --seed
uvicorn app.main:app --reload --port 8000
```

```bash
# Frontend, di terminal lain
cd frontend
cp .env.example .env.local
npm ci
npm run dev
```

Buka http://localhost:3000.

Untuk mengerjakan tampilan tanpa data petak, Gemini, atau OSRM, jalankan `uvicorn tests.mini_app:app --port 8000` sebagai pengganti `app.main:app`. Server tiruan itu tetap butuh PostgreSQL dan angkanya hanya contoh.

Pengujian:

```bash
# Dari folder backend. TEST_DATABASE_URL harus menunjuk database kosong dengan PostGIS, jangan database produksi.
# Tanpa variabel itu, tes yang butuh database dilewati.
python -m pytest
python scripts/smoke_test.py http://localhost:8000     # backend harus sedang menyala

# Dari folder frontend
npm run lint && npm run build
```

Cara deploy ada di [docs/deploy.md](docs/deploy.md).

## Contoh pemakaian

**Petak dengan data jelas**

1. Pilih petak `BRB-WNS-01`, lalu tekan **Jalankan agen**.
2. Periksa perkiraan panen, ubah jumlah atau harga bila perlu, lalu kirim ke pembeli.
3. Buka tautan tiap pembeli dari dashboard. Terima yang pertama dan tawar yang kedua.
4. Kembali ke dashboard, periksa balasan, lalu kunci pesanan.

**Petak dengan data berawan**

1. Pilih petak `BRB-BLK-11`, lalu tekan **Jalankan agen**.
2. Agen menahan penawaran karena rentang tanggal panennya terlalu lebar, lalu menampilkan tiket dan daftar cek lapangan.

![Penawaran ditahan karena data berawan](docs/images/ditahan.png)

## Akun demo

Tidak perlu login. Buka aplikasi lalu ikuti contoh di atas. Untuk mencoba peran pembeli, pakai tautan **Buka halaman pembeli** di dashboard setelah penawaran dikirim.

## Tim

| Peran | Anggota | Tanggung jawab |
| --- | --- | --- |
| P1, AI & Orchestration | _nama_ | LangGraph, Gemini, guardrail, dua gerbang persetujuan |
| P2, Geospatial & Quant | _nama_ | PostGIS, NDVI, perkiraan panen, alokasi dan rute |
| P3, Frontend & Map | _nama_ | Dashboard dan peta |
| P4, Integration, DevOps & Deliverables | _nama_ | Penawaran, halaman pembeli, deploy, pengujian, dokumen |

## Lisensi dan sumber

Kode berlisensi [MIT](LICENSE).

Data:

- Data peta dan lokasi dari [OpenStreetMap](https://www.openstreetmap.org/copyright), © para kontributor OpenStreetMap, berlisensi ODbL. Peta dasarnya disajikan [OpenFreeMap](https://openfreemap.org) dengan skema [OpenMapTiles](https://openmaptiles.org).
- Petak, nilai NDVI, permintaan pembeli, dan kontak adalah data simulasi. Rumus NDVI-nya ada di `db/seed.sql`.
- Bentuk kurva NDVI diukur dari citra Copernicus Sentinel-2 (2026) lewat [Earth Search](https://earth-search.aws.element84.com/v1). Memuat data Copernicus Sentinel yang sudah diolah.
- Harga acuan adalah contoh yang disimpan di database, belum diambil langsung dari PIHPS.

Library utama:

| Library | Lisensi |
| --- | --- |
| Next.js, React, Tailwind CSS, Phosphor Icons | MIT |
| MapLibre GL JS | BSD-3-Clause |
| Red Hat Text (font) | OFL-1.1 |
| FastAPI, LangGraph, SQLAlchemy, GeoAlchemy2 | MIT |
| psycopg 3 | LGPL-3.0 |
| google-genai, TypeScript | Apache-2.0 |
| Uvicorn, HTTPX, NumPy, SciPy | BSD-3-Clause |

Pemakaian alat AI dicatat di [docs/catatan-ai.md](docs/catatan-ai.md).
