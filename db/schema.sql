-- schema.sql
-- Skema basis data PostgreSQL + PostGIS untuk platform Sora (SoraGeo).
-- Wilayah pilot: Kabupaten Brebes (Klaster Wanasari & Bulakamba — Klampok, Sawojajar, Sidamulya; pusat [108.995, -6.885]).
-- Koordinat standar GeoJSON / MapLibre / PostGIS: [longitude, latitude] (WGS84 / EPSG:4326).
-- TODO: Lengkapi definisi kolom, primary/foreign key, dan spatial index saat tahap implementasi.

CREATE EXTENSION IF NOT EXISTS postgis;

-- 1. Tabel plots: poligon petak lahan koperasi (12 petak pilot, mis. BRB-WNS-01 s.d. BRB-BLK-11), komoditas bawang_merah, is_noisy_demo
-- CREATE TABLE IF NOT EXISTS plots (...);

-- 2. Tabel ndvi_timeseries: deret waktu indeks NDVI per petak untuk forecasting & guardrail ketidakpastian
-- CREATE TABLE IF NOT EXISTS ndvi_timeseries (...);

-- 3. Tabel buyers: POI pembeli OSM (warung, katering, restoran, pasar di koridor Brebes-Tegal-Slawi)
-- CREATE TABLE IF NOT EXISTS buyers (...);

-- 4. Tabel market_prices: histori dan acuan harga pasar komoditas default bawang_merah (Allium cepa var. ascalonicum) dengan fallback cache
-- CREATE TABLE IF NOT EXISTS market_prices (...);

-- 5. Tabel agent_runs: metadata eksekusi agen, status HITL gate
--    ('running', 'waiting_gate_1', 'rejected_uncertainty', 'waiting_buyer', 'waiting_gate_2', 'completed', 'cancelled'),
--    trace_logs, forecast, allocations, route_geojson, uncertainty_alert, buyer_replies, dan final_order
-- CREATE TABLE IF NOT EXISTS agent_runs (...);
