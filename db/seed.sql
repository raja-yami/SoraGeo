-- seed.sql
-- Placeholder data awal untuk kebutuhan pengembangan dan demo Sora (SoraGeo).
-- Wilayah pilot: Kabupaten Brebes (Klaster Wanasari & Bulakamba — Klampok, Sawojajar, Sidamulya; pusat [108.995, -6.885]).
-- Komoditas default: bawang_merah (Allium cepa var. ascalonicum).
-- TODO: Isi statement INSERT nyata setelah skema di db/schema.sql difinalisasi.

-- 1. Seed 12 petak lahan pilot (contoh: BRB-WNS-01 Klampok sehat, BRB-BLK-11 Sidamulya is_noisy_demo = true untuk menguji uncertainty guardrail)
-- INSERT INTO plots (...) VALUES (...);
-- INSERT INTO ndvi_timeseries (...) VALUES (...);

-- 2. Seed pembeli OSM koridor Brebes-Tegal-Slawi (warung, katering, restoran, pasar; via script backend/scripts/fetch_osm_buyers.py)
-- INSERT INTO buyers (...) VALUES (...);

-- 3. Seed harga acuan pasar komoditas bawang_merah (cached snapshot PIHPS / Panel Harga Pangan)
-- INSERT INTO market_prices (...) VALUES (...);
