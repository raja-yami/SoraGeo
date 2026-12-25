-- seed.sql
-- Data awal untuk pengembangan dan demo Sora (SoraGeo).
-- Wilayah pilot: Kabupaten Brebes (Klaster Wanasari & Bulakamba - Klampok, Sawojajar, Sidamulya; pusat [108.995, -6.885]).
-- Komoditas default: bawang_merah (Allium cepa var. ascalonicum).
-- Jalankan setelah db/schema.sql. Idempoten: aman dijalankan ulang.
-- ID, kode, nama, dan koordinat selaras dengan frontend/src/lib/mockData.ts dan docs/api-contract.md.

-- 1. Seed 12 petak lahan pilot (BRB-BLK-11 & BRB-BLK-12 is_noisy_demo = true untuk uji uncertainty guardrail)
INSERT INTO plots (id, plot_code, name, district, village, commodity, area_ha, is_noisy_demo, geom)
SELECT v.id, v.plot_code, v.name, v.district, v.village, 'bawang_merah', v.area_ha, v.is_noisy_demo,
       ST_GeometryN(ST_CollectionExtract(ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON(v.geojson), 4326)), 3), 1)
FROM (VALUES
  ('11111111-1111-4111-8111-111111111101'::uuid, 'BRB-WNS-01', 'Petak Klampok Utara 1', 'Wanasari', 'Klampok', 1.25, false,
   '{"type":"Polygon","coordinates":[[[108.9912,-6.8825],[108.9935,-6.8825],[108.9935,-6.8842],[108.9912,-6.8842],[108.9912,-6.8825]]]}'),
  ('11111111-1111-4111-8111-111111111102'::uuid, 'BRB-WNS-02', 'Petak Klampok Timur 2', 'Wanasari', 'Klampok', 1.18, false,
   '{"type":"Polygon","coordinates":[[[108.9942,-6.8821],[108.9965,-6.8821],[108.9965,-6.8838],[108.9942,-6.8838],[108.9942,-6.8821]]]}'),
  ('11111111-1111-4111-8111-111111111103'::uuid, 'BRB-WNS-03', 'Petak Klampok Tengah 3', 'Wanasari', 'Klampok', 1.05, false,
   '{"type":"Polygon","coordinates":[[[108.9914,-6.8852],[108.9937,-6.8852],[108.9937,-6.8869],[108.9914,-6.8869],[108.9914,-6.8852]]]}'),
  ('11111111-1111-4111-8111-111111111104'::uuid, 'BRB-WNS-04', 'Petak Klampok Selatan 4', 'Wanasari', 'Klampok', 1.32, false,
   '{"type":"Polygon","coordinates":[[[108.9946,-6.8854],[108.9968,-6.8854],[108.9968,-6.8872],[108.9946,-6.8872],[108.9946,-6.8854]]]}'),
  ('11111111-1111-4111-8111-111111111105'::uuid, 'BRB-WNS-05', 'Petak Sawojajar Utara 1', 'Wanasari', 'Sawojajar', 1.4, false,
   '{"type":"Polygon","coordinates":[[[109.0005,-6.8798],[109.0029,-6.8798],[109.0029,-6.8816],[109.0005,-6.8816],[109.0005,-6.8798]]]}'),
  ('11111111-1111-4111-8111-111111111106'::uuid, 'BRB-WNS-06', 'Petak Sawojajar Timur 2', 'Wanasari', 'Sawojajar', 1.12, false,
   '{"type":"Polygon","coordinates":[[[109.0038,-6.8804],[109.0061,-6.8804],[109.0061,-6.8822],[109.0038,-6.8822],[109.0038,-6.8804]]]}'),
  ('11111111-1111-4111-8111-111111111107'::uuid, 'BRB-WNS-07', 'Petak Sawojajar Tengah 3', 'Wanasari', 'Sawojajar', 0.98, false,
   '{"type":"Polygon","coordinates":[[[109.0008,-6.8832],[109.0032,-6.8832],[109.0032,-6.885],[109.0008,-6.885],[109.0008,-6.8832]]]}'),
  ('11111111-1111-4111-8111-111111111108'::uuid, 'BRB-WNS-08', 'Petak Sawojajar Selatan 4', 'Wanasari', 'Sawojajar', 1.22, false,
   '{"type":"Polygon","coordinates":[[[109.0041,-6.8838],[109.0065,-6.8838],[109.0065,-6.8856],[109.0041,-6.8856],[109.0041,-6.8838]]]}'),
  ('11111111-1111-4111-8111-111111111109'::uuid, 'BRB-BLK-09', 'Petak Sidamulya Utara 1', 'Bulakamba', 'Sidamulya', 1.3, false,
   '{"type":"Polygon","coordinates":[[[108.9825,-6.8842],[108.9849,-6.8842],[108.9849,-6.886],[108.9825,-6.886],[108.9825,-6.8842]]]}'),
  ('11111111-1111-4111-8111-111111111110'::uuid, 'BRB-BLK-10', 'Petak Sidamulya Timur 2', 'Bulakamba', 'Sidamulya', 1.15, false,
   '{"type":"Polygon","coordinates":[[[108.9858,-6.8846],[108.9882,-6.8846],[108.9882,-6.8864],[108.9858,-6.8864],[108.9858,-6.8846]]]}'),
  ('11111111-1111-4111-8111-111111111111'::uuid, 'BRB-BLK-11', 'Petak Sidamulya Selatan (Noisy)', 'Bulakamba', 'Sidamulya', 0.95, true,
   '{"type":"Polygon","coordinates":[[[108.9828,-6.8874],[108.9852,-6.8874],[108.9852,-6.8892],[108.9828,-6.8892],[108.9828,-6.8874]]]}'),
  ('11111111-1111-4111-8111-111111111112'::uuid, 'BRB-BLK-12', 'Petak Sidamulya Barat (Noisy)', 'Bulakamba', 'Sidamulya', 1.02, true,
   '{"type":"Polygon","coordinates":[[[108.9792,-6.8868],[108.9816,-6.8868],[108.9816,-6.8886],[108.9792,-6.8886],[108.9792,-6.8868]]]}')
) AS v(id, plot_code, name, district, village, area_ha, is_noisy_demo, geojson)
ON CONFLICT (plot_code) DO UPDATE SET
  name          = EXCLUDED.name,
  district      = EXCLUDED.district,
  village       = EXCLUDED.village,
  commodity     = EXCLUDED.commodity,
  area_ha       = EXCLUDED.area_ha,
  is_noisy_demo = EXCLUDED.is_noisy_demo,
  geom          = EXCLUDED.geom;

-- 1b. Deret waktu NDVI awal: 16 observasi per petak (interval 5 hari), observasi terakhir = latest_ndvi pada mockData.
-- Petak noisy memiliki derau besar dan banyak observasi berawan (quality_flag = 'cloudy').
INSERT INTO ndvi_timeseries (plot_id, plot_code, obs_date, ndvi, quality_flag, source)
SELECT p.id, p.plot_code,
       l.latest_obs_date - ((15 - i) * 5),
       GREATEST(0.05, LEAST(0.95, ROUND((
         l.latest_ndvi - (15 - i) * 0.018
         + CASE WHEN i = 15 THEN 0 ELSE (CASE WHEN p.is_noisy_demo THEN 0.12 ELSE 0.015 END) * SIN(i * 2.1 + LENGTH(p.plot_code) + RIGHT(p.plot_code, 2)::int) END
       )::numeric, 3))),
       CASE WHEN p.is_noisy_demo AND i % 3 <> 2 AND i < 15 THEN 'cloudy' ELSE 'good' END,
       'sentinel-2'
FROM (VALUES
  ('BRB-WNS-01', 0.642, DATE '2026-12-20'),
  ('BRB-WNS-02', 0.724, DATE '2026-12-20'),
  ('BRB-WNS-03', 0.695, DATE '2026-12-20'),
  ('BRB-WNS-04', 0.618, DATE '2026-12-20'),
  ('BRB-WNS-05', 0.756, DATE '2026-12-20'),
  ('BRB-WNS-06', 0.654, DATE '2026-12-20'),
  ('BRB-WNS-07', 0.712, DATE '2026-12-20'),
  ('BRB-WNS-08', 0.631, DATE '2026-12-20'),
  ('BRB-BLK-09', 0.741, DATE '2026-12-20'),
  ('BRB-BLK-10', 0.688, DATE '2026-12-20'),
  ('BRB-BLK-11', 0.415, DATE '2026-12-19'),
  ('BRB-BLK-12', 0.392, DATE '2026-12-18')
) AS l(plot_code, latest_ndvi, latest_obs_date)
JOIN plots p ON p.plot_code = l.plot_code
CROSS JOIN generate_series(0, 15) AS i
ON CONFLICT (plot_id, obs_date, source) DO NOTHING;

-- 2. Seed pembeli koridor Brebes-Tegal-Slawi (selaras mockBuyersGeoJson; dapat ditambah via backend/scripts/fetch_osm_buyers.py)
INSERT INTO buyers (id, buyer_code, osm_id, name, buyer_type, city, address, demand_kg_per_week, max_price_per_kg, contact_channel, contact_value, geom)
VALUES
  ('22222222-2222-4222-8222-222222222201'::uuid, 'BYR-BRB-01', 891234501, 'RM Sate Blengong & Katering Brebes', 'restoran', 'Brebes', 'Brebes, Kabupaten Brebes, Jawa Tengah', 350, 34500, 'email', 'pengadaan@rmbrebes.demo', ST_SetSRID(ST_MakePoint(109.0421, -6.8732), 4326)),
  ('22222222-2222-4222-8222-222222222202'::uuid, 'BYR-TGL-02', 891234502, 'Katering Bahari Tegal', 'katering', 'Tegal', 'Tegal, Jawa Tengah', 500, 34500, 'email', 'order@baharikatering.demo', ST_SetSRID(ST_MakePoint(109.1255, -6.8694), 4326)),
  ('22222222-2222-4222-8222-222222222203'::uuid, 'BYR-BRB-03', 891234503, 'Warung Makan Kupat Glabed Wanasari', 'warung', 'Brebes', 'Wanasari, Kabupaten Brebes, Jawa Tengah', 120, 33500, 'whatsapp', '+6281200000103', ST_SetSRID(ST_MakePoint(109.0265, -6.8796), 4326)),
  ('22222222-2222-4222-8222-222222222204'::uuid, 'BYR-BRB-04', 891234504, 'Pasar Induk Brebes', 'pasar', 'Brebes', 'Brebes, Kabupaten Brebes, Jawa Tengah', 800, 32800, 'webhook', 'pasar-brebes@sora.demo', ST_SetSRID(ST_MakePoint(109.0518, -6.8758), 4326)),
  ('22222222-2222-4222-8222-222222222205'::uuid, 'BYR-TGL-05', 891234505, 'Warung Pantura Sumurpanggang', 'warung', 'Tegal', 'Sumurpanggang, Margadana, Tegal', 180, 33800, 'email', 'belanja@panturateagal.demo', ST_SetSRID(ST_MakePoint(109.1082, -6.8745), 4326)),
  ('22222222-2222-4222-8222-222222222206'::uuid, 'BYR-TGL-06', 891234506, 'RM Sari Bahari Alun-Alun Tegal', 'restoran', 'Tegal', 'Alun-Alun Tegal, Jawa Tengah', 280, 34800, 'email', 'purchasing@saribahari.demo', ST_SetSRID(ST_MakePoint(109.1398, -6.8672), 4326)),
  ('22222222-2222-4222-8222-222222222207'::uuid, 'BYR-BRB-07', 891234507, 'Katering Dapur Bulakamba', 'katering', 'Brebes', 'Bulakamba, Kabupaten Brebes, Jawa Tengah', 250, 34000, 'email', 'dapur@bulakambakatering.demo', ST_SetSRID(ST_MakePoint(108.9635, -6.8705), 4326)),
  ('22222222-2222-4222-8222-222222222208'::uuid, 'BYR-SLW-08', 891234508, 'Pasar Induk Trayeman Slawi', 'pasar', 'Slawi', 'Trayeman, Slawi, Kabupaten Tegal', 600, 33200, 'webhook', 'slawi-market@sora.demo', ST_SetSRID(ST_MakePoint(109.1376, -6.9894), 4326))
ON CONFLICT (buyer_code) DO UPDATE SET
  osm_id             = EXCLUDED.osm_id,
  name               = EXCLUDED.name,
  buyer_type         = EXCLUDED.buyer_type,
  city               = EXCLUDED.city,
  address            = EXCLUDED.address,
  demand_kg_per_week = EXCLUDED.demand_kg_per_week,
  max_price_per_kg   = EXCLUDED.max_price_per_kg,
  contact_channel    = EXCLUDED.contact_channel,
  contact_value      = EXCLUDED.contact_value,
  geom               = EXCLUDED.geom;

-- 3. Harga acuan pasar bawang_merah (snapshot cache PIHPS / Panel Harga Pangan; terbaru = mockMarketPrice)
INSERT INTO market_prices (commodity, region, source, price_per_kg, price_min_per_kg, price_max_per_kg, is_fallback_cache, recorded_at)
VALUES
  ('bawang_merah', 'Brebes - Wanasari/Bulakamba', 'PIHPS / Panel Harga Pangan (Cached Snapshot)', 31200, 28800, 34200, true, '2026-12-17T08:00:00+07:00'),
  ('bawang_merah', 'Brebes - Wanasari/Bulakamba', 'PIHPS / Panel Harga Pangan (Cached Snapshot)', 31600, 29000, 34500, true, '2026-12-20T08:00:00+07:00'),
  ('bawang_merah', 'Brebes - Wanasari/Bulakamba', 'PIHPS / Panel Harga Pangan (Cached Snapshot)', 32000, 29500, 35000, true, '2026-12-24T08:00:00+07:00')
ON CONFLICT (commodity, source, recorded_at) DO NOTHING;