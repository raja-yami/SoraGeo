# Sora (SoraGeo)

Platform web geospasial koperasi hortikultura berbasis agentic AI untuk kompetisi **Tech League 2026 - Software Development** (tema: *Agentic Era*).

- **Wilayah Pilot:** Kabupaten Brebes (Klaster Wanasari & Bulakamba — Klampok, Sawojajar, Sidamulya; pusat `[108.995, -6.885]`)
- **Komoditas Default:** `bawang_merah` (*Allium cepa* var. *ascalonicum*)

> **Status:** Scaffold monorepo awal (belum memuat logika bisnis).

## Tech Stack
- **Backend:** FastAPI, LangGraph, Gemini Function Calling, PostgreSQL + PostGIS
- **Frontend:** Next.js (App Router), TypeScript, MapLibre GL, Tailwind CSS
- **Quant & Routing:** SciPy/NumPy (NDVI curve fitting & prediction interval), OSRM (dengan fallback)

## Struktur Monorepo
- `.github/workflows/` — CI dasar untuk lint/syntax & build check backend/frontend
- `backend/` — API FastAPI, orkestrasi agen LangGraph (dual HITL + uncertainty guardrail), modul kuantitatif, dan script seeding
- `frontend/` — Dashboard geospasial koperasi dan portal respon pembeli berbasis Next.js + MapLibre GL
- `db/` — Skema PostGIS dan data seed awal (12 petak pilot Brebes, pembeli OSM koridor Brebes–Tegal–Slawi, harga `bawang_merah`)
- `docs/` — Kontrak API, diagram arsitektur agentic, dan skenario video demo

## Cara Run Lokal (Placeholder)

### 1. Database (PostgreSQL + PostGIS)
```bash
# Jalankan instance PostgreSQL dengan ekstensi PostGIS, lalu terapkan:
psql "$DATABASE_URL" -f db/schema.sql
psql "$DATABASE_URL" -f db/seed.sql
```

### 2. Backend (FastAPI)
```bash
cd backend
cp .env.example .env
python -m venv .venv
# Windows: .venv\Scripts\activate | Linux/macOS: source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

### 3. Frontend (Next.js)
```bash
cd frontend
cp .env.example .env.local
npm install
npm run dev
```

## Pembagian Peran Tim
| Peran | Anggota | Tanggung Jawab Utama |
| --- | --- | --- |
| AI / Agentic Engineer | TBD | LangGraph `StateGraph`, Gemini Function Calling, guardrail, prompts |
| Backend & Geospatial Engineer | TBD | FastAPI endpoints, PostGIS schema/seed, webhook, OSRM routing |
| Quant / Data Engineer | TBD | NDVI curve fitting, prediction interval, optimizer alokasi |
| Frontend & UI Engineer | TBD | Dashboard Next.js, MapLibre GL, TraceLogPanel, Approval Gates |
