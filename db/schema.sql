-- schema.sql
-- Skema basis data PostgreSQL + PostGIS untuk platform AgroMatch Agent.
-- TODO: Lengkapi definisi kolom, primary/foreign key, dan spatial index saat tahap implementasi.

CREATE EXTENSION IF NOT EXISTS postgis;

-- 1. Tabel plots: poligon petak lahan koperasi hortikultura, komoditas, status kualitas data
-- CREATE TABLE IF NOT EXISTS plots (...);

-- 2. Tabel ndvi_timeseries: deret waktu indeks NDVI per petak untuk forecasting & guardrail
-- CREATE TABLE IF NOT EXISTS ndvi_timeseries (...);

-- 3. Tabel buyers: POI pembeli (pasar/pengepul/horeka) berbasis lokasi geospasial
-- CREATE TABLE IF NOT EXISTS buyers (...);

-- 4. Tabel market_prices: histori dan acuan harga pasar komoditas (mis. cabai rawit)
-- CREATE TABLE IF NOT EXISTS market_prices (...);

-- 5. Tabel agent_runs: metadata eksekusi agen, status HITL gate, dan ringkasan hasil
-- CREATE TABLE IF NOT EXISTS agent_runs (...);
