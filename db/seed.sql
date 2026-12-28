-- seed.sql
-- Data awal untuk pengembangan dan demo Sora (SoraGeo).
-- Wilayah pilot: Kabupaten Brebes (Klaster Wanasari & Bulakamba - Klampok, Sawojajar, Luwungragi; pusat [109.0, -6.852]).
-- Komoditas default: bawang_merah (Allium cepa var. ascalonicum).
-- Jalankan setelah db/schema.sql. Idempoten: aman dijalankan ulang.
-- ID, kode, nama, dan koordinat selaras dengan frontend/src/lib/mockData.ts dan docs/api-contract.md.

-- 1. Seed 12 petak lahan pilot (BRB-BLK-11 & BRB-BLK-12 is_noisy_demo = true untuk uji uncertainty guardrail)
INSERT INTO plots (id, plot_code, name, district, village, commodity, area_ha, is_noisy_demo, geom)
SELECT v.id, v.plot_code, v.name, v.district, v.village, 'bawang_merah', v.area_ha, v.is_noisy_demo,
       ST_GeometryN(ST_CollectionExtract(ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON(v.geojson), 4326)), 3), 1)
FROM (VALUES
  ('11111111-1111-4111-8111-111111111101'::uuid, 'BRB-WNS-01', 'Petak Klampok Utara 1', 'Wanasari', 'Klampok', 1.25, false,
   '{"type":"Polygon","coordinates":[[[108.993782,-6.860892],[108.994794,-6.861112],[108.994998,-6.860148],[108.994008,-6.859911],[108.993782,-6.860892]]]}'),
  ('11111111-1111-4111-8111-111111111102'::uuid, 'BRB-WNS-02', 'Petak Klampok Timur 2', 'Wanasari', 'Klampok', 1.18, false,
   '{"type":"Polygon","coordinates":[[[108.995009,-6.861109],[108.995993,-6.861324],[108.99619,-6.860387],[108.995228,-6.860156],[108.995009,-6.861109]]]}'),
  ('11111111-1111-4111-8111-111111111103'::uuid, 'BRB-WNS-03', 'Petak Klampok Tengah 3', 'Wanasari', 'Klampok', 1.05, false,
   '{"type":"Polygon","coordinates":[[[108.993684,-6.862027],[108.994612,-6.862229],[108.994798,-6.861346],[108.993891,-6.861128],[108.993684,-6.862027]]]}'),
  ('11111111-1111-4111-8111-111111111104'::uuid, 'BRB-WNS-04', 'Petak Klampok Selatan 4', 'Wanasari', 'Klampok', 1.32, false,
   '{"type":"Polygon","coordinates":[[[108.994809,-6.862294],[108.995849,-6.862521],[108.996058,-6.86153],[108.995041,-6.861286],[108.994809,-6.862294]]]}'),
  ('11111111-1111-4111-8111-111111111105'::uuid, 'BRB-WNS-05', 'Petak Sawojajar Utara 1', 'Wanasari', 'Sawojajar', 1.4, false,
   '{"type":"Polygon","coordinates":[[[109.010112,-6.824422],[109.011207,-6.82437],[109.011151,-6.823329],[109.010074,-6.823357],[109.010112,-6.824422]]]}'),
  ('11111111-1111-4111-8111-111111111106'::uuid, 'BRB-WNS-06', 'Petak Sawojajar Timur 2', 'Wanasari', 'Sawojajar', 1.12, false,
   '{"type":"Polygon","coordinates":[[[109.011394,-6.824271],[109.012374,-6.824225],[109.012323,-6.823293],[109.01136,-6.823319],[109.011394,-6.824271]]]}'),
  ('11111111-1111-4111-8111-111111111107'::uuid, 'BRB-WNS-07', 'Petak Sawojajar Tengah 3', 'Wanasari', 'Sawojajar', 0.98, false,
   '{"type":"Polygon","coordinates":[[[109.010355,-6.825497],[109.011271,-6.825454],[109.011224,-6.824583],[109.010323,-6.824607],[109.010355,-6.825497]]]}'),
  ('11111111-1111-4111-8111-111111111108'::uuid, 'BRB-WNS-08', 'Petak Sawojajar Selatan 4', 'Wanasari', 'Sawojajar', 1.22, false,
   '{"type":"Polygon","coordinates":[[[109.011515,-6.82546],[109.012537,-6.825412],[109.012484,-6.82444],[109.011479,-6.824466],[109.011515,-6.82546]]]}'),
  ('11111111-1111-4111-8111-111111111109'::uuid, 'BRB-BLK-09', 'Petak Luwungragi Utara 1', 'Bulakamba', 'Luwungragi', 1.3, false,
   '{"type":"Polygon","coordinates":[[[108.988407,-6.881574],[108.989452,-6.881414],[108.989293,-6.880422],[108.988264,-6.880558],[108.988407,-6.881574]]]}'),
  ('11111111-1111-4111-8111-111111111110'::uuid, 'BRB-BLK-10', 'Petak Luwungragi Timur 2', 'Bulakamba', 'Luwungragi', 1.15, false,
   '{"type":"Polygon","coordinates":[[[108.989644,-6.881319],[108.990627,-6.881169],[108.990477,-6.880236],[108.989509,-6.880363],[108.989644,-6.881319]]]}'),
  ('11111111-1111-4111-8111-111111111111'::uuid, 'BRB-BLK-11', 'Petak Luwungragi Selatan 3', 'Bulakamba', 'Luwungragi', 0.95, true,
   '{"type":"Polygon","coordinates":[[[108.989944,-6.882416],[108.990837,-6.882279],[108.990701,-6.881431],[108.989821,-6.881547],[108.989944,-6.882416]]]}'),
  ('11111111-1111-4111-8111-111111111112'::uuid, 'BRB-BLK-12', 'Petak Luwungragi Barat 4', 'Bulakamba', 'Luwungragi', 1.02, true,
   '{"type":"Polygon","coordinates":[[[108.988737,-6.88265],[108.989662,-6.882509],[108.989521,-6.88163],[108.98861,-6.88175],[108.988737,-6.88265]]]}')
) AS v(id, plot_code, name, district, village, area_ha, is_noisy_demo, geojson)
ON CONFLICT (plot_code) DO UPDATE SET
  name          = EXCLUDED.name,
  district      = EXCLUDED.district,
  village       = EXCLUDED.village,
  commodity     = EXCLUDED.commodity,
  area_ha       = EXCLUDED.area_ha,
  is_noisy_demo = EXCLUDED.is_noisy_demo,
  geom          = EXCLUDED.geom;

-- 1b. Deret waktu NDVI simulasi: 16 titik per petak (interval 5 hari), bukan hasil baca satelit di petak itu.
-- Bentuk kurvanya sama dengan CROPS di backend/app/quant/ndvi_forecast.py: naik, mendatar, lalu turun menjelang
-- panen 60 HST. age_days = umur tanaman (HST) pada pengamatan terakhir, amplitude = tinggi kurva petak itu.
-- Tanggal panennya tersebar 30 Desember sampai 24 Januari, supaya sampai penjurian selesai (19 Januari 2027)
-- selalu ada petak yang masih bisa ditawarkan. Dijaga test_agent_planner.py.
-- Petak noisy memiliki derau besar dan banyak observasi berawan (quality_flag = 'cloudy').
-- Baris simulasi lama dihapus dulu supaya rumus yang berubah tidak bercampur. Baris 'sentinel-2' tidak disentuh.
DELETE FROM ndvi_timeseries WHERE source = 'simulasi';
INSERT INTO ndvi_timeseries (plot_id, plot_code, obs_date, ndvi, quality_flag, source)
SELECT p.id, p.plot_code,
       l.latest_obs_date - ((15 - i) * 5),
       GREATEST(0.05, LEAST(0.95, ROUND((
         0.18 + l.amplitude * (1 / (1 + EXP(-(age - 26) / 5.9)) - 1 / (1 + EXP(-(age - 55) / 5.0)))
         + (CASE WHEN p.is_noisy_demo THEN 0.12 ELSE 0.02 END) * SIN(i * 2.1 + LENGTH(p.plot_code) + RIGHT(p.plot_code, 2)::int)
       )::numeric, 3))),
       CASE WHEN p.is_noisy_demo AND i % 3 <> 2 AND i < 15 THEN 'cloudy' ELSE 'good' END,
       'simulasi'
FROM (VALUES
  ('BRB-WNS-01', 44, 0.38, DATE '2026-12-26'),
  ('BRB-WNS-02', 52, 0.36, DATE '2026-12-26'),
  ('BRB-WNS-03', 38, 0.35, DATE '2026-12-26'),
  ('BRB-WNS-04', 32, 0.40, DATE '2026-12-26'),
  ('BRB-WNS-05', 56, 0.34, DATE '2026-12-26'),
  ('BRB-WNS-06', 34, 0.37, DATE '2026-12-26'),
  ('BRB-WNS-07', 50, 0.39, DATE '2026-12-26'),
  ('BRB-WNS-08', 32, 0.42, DATE '2026-12-26'),
  ('BRB-BLK-09', 54, 0.36, DATE '2026-12-26'),
  ('BRB-BLK-10', 33, 0.40, DATE '2026-12-26'),
  ('BRB-BLK-11', 42, 0.36, DATE '2026-12-21'),
  ('BRB-BLK-12', 38, 0.34, DATE '2026-12-21')
) AS l(plot_code, age_days, amplitude, latest_obs_date)
JOIN plots p ON p.plot_code = l.plot_code
CROSS JOIN generate_series(0, 15) AS i
CROSS JOIN LATERAL (SELECT (l.age_days - (15 - i) * 5)::float8 AS age) AS a;

-- 2. Seed pembeli koridor Brebes-Tegal-Slawi (simulasi, jadi osm_id kosong; calon pembeli asli diambil lewat backend/scripts/fetch_osm_buyers.py)
INSERT INTO buyers (id, buyer_code, osm_id, name, buyer_type, city, address, demand_kg_per_week, max_price_per_kg, contact_channel, contact_value, geom)
VALUES
  ('22222222-2222-4222-8222-222222222201'::uuid, 'BYR-BRB-01', NULL, 'RM Sate Blengong & Katering Brebes (simulasi)', 'restoran', 'Brebes', 'Brebes, Kabupaten Brebes, Jawa Tengah', 350, 34500, 'email', 'pengadaan@rmbrebes.demo', ST_SetSRID(ST_MakePoint(109.0421, -6.8732), 4326)),
  ('22222222-2222-4222-8222-222222222202'::uuid, 'BYR-TGL-02', NULL, 'Katering Bahari Tegal (simulasi)', 'katering', 'Tegal', 'Tegal, Jawa Tengah', 500, 34500, 'email', 'order@baharikatering.demo', ST_SetSRID(ST_MakePoint(109.1255, -6.8694), 4326)),
  ('22222222-2222-4222-8222-222222222203'::uuid, 'BYR-BRB-03', NULL, 'Warung Makan Kupat Glabed Wanasari (simulasi)', 'warung', 'Brebes', 'Wanasari, Kabupaten Brebes, Jawa Tengah', 120, 33500, 'whatsapp', '+6281200000103', ST_SetSRID(ST_MakePoint(109.0265, -6.8796), 4326)),
  ('22222222-2222-4222-8222-222222222204'::uuid, 'BYR-BRB-04', NULL, 'Pasar Induk Brebes (simulasi)', 'pasar', 'Brebes', 'Brebes, Kabupaten Brebes, Jawa Tengah', 800, 32800, 'webhook', 'pasar-brebes@sora.demo', ST_SetSRID(ST_MakePoint(109.0518, -6.8758), 4326)),
  ('22222222-2222-4222-8222-222222222205'::uuid, 'BYR-TGL-05', NULL, 'Warung Pantura Sumurpanggang (simulasi)', 'warung', 'Tegal', 'Sumurpanggang, Margadana, Tegal', 180, 33800, 'email', 'belanja@panturateagal.demo', ST_SetSRID(ST_MakePoint(109.1082, -6.8745), 4326)),
  ('22222222-2222-4222-8222-222222222206'::uuid, 'BYR-TGL-06', NULL, 'RM Sari Bahari Alun-Alun Tegal (simulasi)', 'restoran', 'Tegal', 'Alun-Alun Tegal, Jawa Tengah', 280, 34800, 'email', 'purchasing@saribahari.demo', ST_SetSRID(ST_MakePoint(109.1398, -6.8672), 4326)),
  ('22222222-2222-4222-8222-222222222207'::uuid, 'BYR-BRB-07', NULL, 'Katering Dapur Bulakamba (simulasi)', 'katering', 'Brebes', 'Bulakamba, Kabupaten Brebes, Jawa Tengah', 250, 34000, 'email', 'dapur@bulakambakatering.demo', ST_SetSRID(ST_MakePoint(108.9635, -6.8705), 4326)),
  ('22222222-2222-4222-8222-222222222208'::uuid, 'BYR-SLW-08', NULL, 'Pasar Induk Trayeman Slawi (simulasi)', 'pasar', 'Slawi', 'Trayeman, Slawi, Kabupaten Tegal', 600, 33200, 'webhook', 'slawi-market@sora.demo', ST_SetSRID(ST_MakePoint(109.1376, -6.9894), 4326))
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

-- 3. Harga acuan bawang_merah: data contoh, bukan salinan PIHPS atau Panel Harga Pangan
INSERT INTO market_prices (commodity, region, source, price_per_kg, price_min_per_kg, price_max_per_kg, is_fallback_cache, recorded_at)
VALUES
  ('bawang_merah', 'Brebes - Wanasari/Bulakamba', 'data contoh', 31200, 28800, 34200, true, '2026-12-17T08:00:00+07:00'),
  ('bawang_merah', 'Brebes - Wanasari/Bulakamba', 'data contoh', 31600, 29000, 34500, true, '2026-12-20T08:00:00+07:00'),
  ('bawang_merah', 'Brebes - Wanasari/Bulakamba', 'data contoh', 32000, 29500, 35000, true, '2026-12-24T08:00:00+07:00')
ON CONFLICT (commodity, source, recorded_at) DO NOTHING;