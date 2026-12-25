// Mock JSON sesuai docs/api-contract.md untuk pengembangan paralel frontend.
// Wilayah Pilot: Kabupaten Brebes (Klaster Wanasari & Bulakamba — Klampok, Sawojajar, Sidamulya).
// Komoditas Default: bawang_merah (Allium cepa var. ascalonicum).
import type {
  AgentRunResponse,
  ApproveGate1Response,
  ApproveGate2Response,
  BuyerFeatureCollection,
  BuyerWebhookResponse,
  LonLat,
  MarketPriceResponse,
  PlotFeatureCollection,
} from "../types/contract";

// Standar koordinat GeoJSON / MapLibre: [lng, lat] (WGS84 / EPSG:4326)
export const DEFAULT_MAP_CENTER: LonLat = [108.995, -6.885];
export const DEFAULT_MAP_ZOOM = 12;
export const DEFAULT_COMMODITY = "bawang_merah";

// 12 petak pilot di koridor Klampok–Sawojajar–Sidamulya (10 sehat, 2 noisy demo)
export const mockPlotsGeoJson: PlotFeatureCollection = {
  type: "FeatureCollection",
  features: [
    // Klampok, Wanasari (4 petak sehat)
    {
      type: "Feature",
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [108.9912, -6.8825],
            [108.9935, -6.8825],
            [108.9935, -6.8842],
            [108.9912, -6.8842],
            [108.9912, -6.8825],
          ],
        ],
      },
      properties: {
        id: "11111111-1111-4111-8111-111111111101",
        code: "BRB-WNS-01",
        name: "Petak Klampok Utara 1",
        village: "Klampok",
        district: "Wanasari",
        commodity: "bawang_merah",
        area_ha: 1.25,
        latest_ndvi: 0.642,
        latest_obs_date: "2026-12-20",
        is_noisy_demo: false,
      },
    },
    {
      type: "Feature",
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [108.9942, -6.8821],
            [108.9965, -6.8821],
            [108.9965, -6.8838],
            [108.9942, -6.8838],
            [108.9942, -6.8821],
          ],
        ],
      },
      properties: {
        id: "11111111-1111-4111-8111-111111111102",
        code: "BRB-WNS-02",
        name: "Petak Klampok Timur 2",
        village: "Klampok",
        district: "Wanasari",
        commodity: "bawang_merah",
        area_ha: 1.18,
        latest_ndvi: 0.724,
        latest_obs_date: "2026-12-20",
        is_noisy_demo: false,
      },
    },
    {
      type: "Feature",
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [108.9914, -6.8852],
            [108.9937, -6.8852],
            [108.9937, -6.8869],
            [108.9914, -6.8869],
            [108.9914, -6.8852],
          ],
        ],
      },
      properties: {
        id: "11111111-1111-4111-8111-111111111103",
        code: "BRB-WNS-03",
        name: "Petak Klampok Tengah 3",
        village: "Klampok",
        district: "Wanasari",
        commodity: "bawang_merah",
        area_ha: 1.05,
        latest_ndvi: 0.695,
        latest_obs_date: "2026-12-20",
        is_noisy_demo: false,
      },
    },
    {
      type: "Feature",
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [108.9946, -6.8854],
            [108.9968, -6.8854],
            [108.9968, -6.8872],
            [108.9946, -6.8872],
            [108.9946, -6.8854],
          ],
        ],
      },
      properties: {
        id: "11111111-1111-4111-8111-111111111104",
        code: "BRB-WNS-04",
        name: "Petak Klampok Selatan 4",
        village: "Klampok",
        district: "Wanasari",
        commodity: "bawang_merah",
        area_ha: 1.32,
        latest_ndvi: 0.618,
        latest_obs_date: "2026-12-20",
        is_noisy_demo: false,
      },
    },
    // Sawojajar, Wanasari (4 petak sehat)
    {
      type: "Feature",
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [109.0005, -6.8798],
            [109.0029, -6.8798],
            [109.0029, -6.8816],
            [109.0005, -6.8816],
            [109.0005, -6.8798],
          ],
        ],
      },
      properties: {
        id: "11111111-1111-4111-8111-111111111105",
        code: "BRB-WNS-05",
        name: "Petak Sawojajar Utara 1",
        village: "Sawojajar",
        district: "Wanasari",
        commodity: "bawang_merah",
        area_ha: 1.4,
        latest_ndvi: 0.756,
        latest_obs_date: "2026-12-20",
        is_noisy_demo: false,
      },
    },
    {
      type: "Feature",
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [109.0038, -6.8804],
            [109.0061, -6.8804],
            [109.0061, -6.8822],
            [109.0038, -6.8822],
            [109.0038, -6.8804],
          ],
        ],
      },
      properties: {
        id: "11111111-1111-4111-8111-111111111106",
        code: "BRB-WNS-06",
        name: "Petak Sawojajar Timur 2",
        village: "Sawojajar",
        district: "Wanasari",
        commodity: "bawang_merah",
        area_ha: 1.12,
        latest_ndvi: 0.654,
        latest_obs_date: "2026-12-20",
        is_noisy_demo: false,
      },
    },
    {
      type: "Feature",
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [109.0008, -6.8832],
            [109.0032, -6.8832],
            [109.0032, -6.885],
            [109.0008, -6.885],
            [109.0008, -6.8832],
          ],
        ],
      },
      properties: {
        id: "11111111-1111-4111-8111-111111111107",
        code: "BRB-WNS-07",
        name: "Petak Sawojajar Tengah 3",
        village: "Sawojajar",
        district: "Wanasari",
        commodity: "bawang_merah",
        area_ha: 0.98,
        latest_ndvi: 0.712,
        latest_obs_date: "2026-12-20",
        is_noisy_demo: false,
      },
    },
    {
      type: "Feature",
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [109.0041, -6.8838],
            [109.0065, -6.8838],
            [109.0065, -6.8856],
            [109.0041, -6.8856],
            [109.0041, -6.8838],
          ],
        ],
      },
      properties: {
        id: "11111111-1111-4111-8111-111111111108",
        code: "BRB-WNS-08",
        name: "Petak Sawojajar Selatan 4",
        village: "Sawojajar",
        district: "Wanasari",
        commodity: "bawang_merah",
        area_ha: 1.22,
        latest_ndvi: 0.631,
        latest_obs_date: "2026-12-20",
        is_noisy_demo: false,
      },
    },
    // Sidamulya, Bulakamba (2 petak sehat + 2 petak noisy demo)
    {
      type: "Feature",
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [108.9825, -6.8842],
            [108.9849, -6.8842],
            [108.9849, -6.886],
            [108.9825, -6.886],
            [108.9825, -6.8842],
          ],
        ],
      },
      properties: {
        id: "11111111-1111-4111-8111-111111111109",
        code: "BRB-BLK-09",
        name: "Petak Sidamulya Utara 1",
        village: "Sidamulya",
        district: "Bulakamba",
        commodity: "bawang_merah",
        area_ha: 1.3,
        latest_ndvi: 0.741,
        latest_obs_date: "2026-12-20",
        is_noisy_demo: false,
      },
    },
    {
      type: "Feature",
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [108.9858, -6.8846],
            [108.9882, -6.8846],
            [108.9882, -6.8864],
            [108.9858, -6.8864],
            [108.9858, -6.8846],
          ],
        ],
      },
      properties: {
        id: "11111111-1111-4111-8111-111111111110",
        code: "BRB-BLK-10",
        name: "Petak Sidamulya Timur 2",
        village: "Sidamulya",
        district: "Bulakamba",
        commodity: "bawang_merah",
        area_ha: 1.15,
        latest_ndvi: 0.688,
        latest_obs_date: "2026-12-20",
        is_noisy_demo: false,
      },
    },
    {
      type: "Feature",
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [108.9828, -6.8874],
            [108.9852, -6.8874],
            [108.9852, -6.8892],
            [108.9828, -6.8892],
            [108.9828, -6.8874],
          ],
        ],
      },
      properties: {
        id: "11111111-1111-4111-8111-111111111111",
        code: "BRB-BLK-11",
        name: "Petak Sidamulya Selatan (Noisy)",
        village: "Sidamulya",
        district: "Bulakamba",
        commodity: "bawang_merah",
        area_ha: 0.95,
        latest_ndvi: 0.415,
        latest_obs_date: "2026-12-19",
        is_noisy_demo: true,
      },
    },
    {
      type: "Feature",
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [108.9792, -6.8868],
            [108.9816, -6.8868],
            [108.9816, -6.8886],
            [108.9792, -6.8886],
            [108.9792, -6.8868],
          ],
        ],
      },
      properties: {
        id: "11111111-1111-4111-8111-111111111112",
        code: "BRB-BLK-12",
        name: "Petak Sidamulya Barat (Noisy)",
        village: "Sidamulya",
        district: "Bulakamba",
        commodity: "bawang_merah",
        area_ha: 1.02,
        latest_ndvi: 0.392,
        latest_obs_date: "2026-12-18",
        is_noisy_demo: true,
      },
    },
  ],
};

// Titik pembeli OSM di koridor Brebes–Tegal–Slawi
export const mockBuyersGeoJson: BuyerFeatureCollection = {
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      geometry: {
        type: "Point",
        coordinates: [109.0421, -6.8732],
      },
      properties: {
        id: "22222222-2222-4222-8222-222222222201",
        osm_id: 891234501,
        name: "RM Sate Blengong & Katering Brebes",
        buyer_type: "restoran",
        city: "Brebes",
        demand_kg_per_week: 350,
        max_price_per_kg: 34500,
        contact_channel: "email",
        contact_value: "pengadaan@rmbrebes.demo",
      },
    },
    {
      type: "Feature",
      geometry: {
        type: "Point",
        coordinates: [109.1255, -6.8694],
      },
      properties: {
        id: "22222222-2222-4222-8222-222222222202",
        osm_id: 891234502,
        name: "Katering Bahari Tegal",
        buyer_type: "katering",
        city: "Tegal",
        demand_kg_per_week: 500,
        max_price_per_kg: 34500,
        contact_channel: "email",
        contact_value: "order@baharikatering.demo",
      },
    },
    {
      type: "Feature",
      geometry: {
        type: "Point",
        coordinates: [109.0265, -6.8796],
      },
      properties: {
        id: "22222222-2222-4222-8222-222222222203",
        osm_id: 891234503,
        name: "Warung Makan Kupat Glabed Wanasari",
        buyer_type: "warung",
        city: "Brebes",
        demand_kg_per_week: 120,
        max_price_per_kg: 33500,
        contact_channel: "whatsapp",
        contact_value: "+6281200000103",
      },
    },
    {
      type: "Feature",
      geometry: {
        type: "Point",
        coordinates: [109.0518, -6.8758],
      },
      properties: {
        id: "22222222-2222-4222-8222-222222222204",
        osm_id: 891234504,
        name: "Pasar Induk Brebes",
        buyer_type: "pasar",
        city: "Brebes",
        demand_kg_per_week: 800,
        max_price_per_kg: 32800,
        contact_channel: "webhook",
        contact_value: "pasar-brebes@sora.demo",
      },
    },
    {
      type: "Feature",
      geometry: {
        type: "Point",
        coordinates: [109.1082, -6.8745],
      },
      properties: {
        id: "22222222-2222-4222-8222-222222222205",
        osm_id: 891234505,
        name: "Warung Pantura Sumurpanggang",
        buyer_type: "warung",
        city: "Tegal",
        demand_kg_per_week: 180,
        max_price_per_kg: 33800,
        contact_channel: "email",
        contact_value: "belanja@panturateagal.demo",
      },
    },
    {
      type: "Feature",
      geometry: {
        type: "Point",
        coordinates: [109.1398, -6.8672],
      },
      properties: {
        id: "22222222-2222-4222-8222-222222222206",
        osm_id: 891234506,
        name: "RM Sari Bahari Alun-Alun Tegal",
        buyer_type: "restoran",
        city: "Tegal",
        demand_kg_per_week: 280,
        max_price_per_kg: 34800,
        contact_channel: "email",
        contact_value: "purchasing@saribahari.demo",
      },
    },
    {
      type: "Feature",
      geometry: {
        type: "Point",
        coordinates: [108.9635, -6.8705],
      },
      properties: {
        id: "22222222-2222-4222-8222-222222222207",
        osm_id: 891234507,
        name: "Katering Dapur Bulakamba",
        buyer_type: "katering",
        city: "Brebes",
        demand_kg_per_week: 250,
        max_price_per_kg: 34000,
        contact_channel: "email",
        contact_value: "dapur@bulakambakatering.demo",
      },
    },
    {
      type: "Feature",
      geometry: {
        type: "Point",
        coordinates: [109.1376, -6.9894],
      },
      properties: {
        id: "22222222-2222-4222-8222-222222222208",
        osm_id: 891234508,
        name: "Pasar Induk Trayeman Slawi",
        buyer_type: "pasar",
        city: "Slawi",
        demand_kg_per_week: 600,
        max_price_per_kg: 33200,
        contact_channel: "webhook",
        contact_value: "slawi-market@sora.demo",
      },
    },
  ],
};

export const mockMarketPrice: MarketPriceResponse = {
  commodity: "bawang_merah",
  region: "Brebes - Wanasari/Bulakamba",
  reference_price_per_kg: 32000,
  price_range: { min: 29500, max: 35000 },
  source: "PIHPS / Panel Harga Pangan (Cached Snapshot)",
  recorded_at: "2026-12-24T08:00:00+07:00",
  is_fallback_cache: true,
};

// Skenario A: Lolos ke Gate 1 (petak sehat BRB-WNS-01, alokasi Brebes/Tegal + route_geojson)
export const mockRunGate1: AgentRunResponse = {
  run_id: "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
  thread_id: "thread-9b1deb4d",
  status: "waiting_gate_1",
  goal: "Bawang merah kami di klaster Wanasari-Bulakamba siap panen kapan dan jual ke siapa dengan margin terbaik?",
  trace_logs: [
    {
      step: "fetch_ndvi_timeseries",
      status: "ok",
      timestamp: "2026-12-24T20:10:01+07:00",
      summary:
        "Mengambil 16 observasi NDVI Sentinel-2 untuk petak BRB-WNS-01 (Klampok).",
    },
    {
      step: "predict_harvest_stats",
      status: "ok",
      timestamp: "2026-12-24T20:10:02+07:00",
      summary:
        "Estimasi panen 2026-12-29 (±1.4 hari, CI 95%), volume 1.200 kg. Lolos ambang ketidakpastian.",
    },
    {
      step: "match_buyers_and_route",
      status: "ok",
      timestamp: "2026-12-24T20:10:03+07:00",
      summary: "Memilih 2 pembeli optimal di koridor Brebes-Tegal via OSRM.",
    },
  ],
  forecast: {
    plot_id: "11111111-1111-4111-8111-111111111101",
    plot_code: "BRB-WNS-01",
    plot_name: "Petak Klampok Utara 1",
    commodity: "bawang_merah",
    harvest_date: "2026-12-29",
    harvest_window_days: 1.4,
    volume_kg: 1200,
    volume_ci_low_kg: 1090,
    volume_ci_high_kg: 1310,
    uncertainty_score: 0.14,
    is_reliable: true,
  },
  allocations: [
    {
      buyer_id: "22222222-2222-4222-8222-222222222201",
      buyer_name: "RM Sate Blengong & Katering Brebes",
      buyer_type: "restoran",
      allocated_kg: 350,
      offer_price_per_kg: 33500,
      distance_km: 6.8,
      est_logistics_cost: 115000,
      est_net_margin: 11610000,
    },
    {
      buyer_id: "22222222-2222-4222-8222-222222222202",
      buyer_name: "Katering Bahari Tegal",
      buyer_type: "katering",
      allocated_kg: 500,
      offer_price_per_kg: 34000,
      distance_km: 17.4,
      est_logistics_cost: 260000,
      est_net_margin: 16740000,
    },
  ],
  route_geojson: {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        geometry: {
          type: "LineString",
          coordinates: [
            [108.9923, -6.8833],
            [109.0421, -6.8732],
            [109.1255, -6.8694],
          ],
        },
        properties: {
          total_distance_km: 24.2,
          est_duration_min: 46,
          routing_source: "osrm",
        },
      },
    ],
  },
  uncertainty_alert: null,
  buyer_replies: [],
  final_order: null,
};

// Skenario B: Ditolak oleh Guardrail Ketidakpastian (petak noisy BRB-BLK-11 + tiket verifikasi)
export const mockRunRejectedUncertainty: AgentRunResponse = {
  run_id: "4c8a1f20-9a11-4d2e-8c1a-77f01a229901",
  thread_id: "thread-4c8a1f20",
  status: "rejected_uncertainty",
  goal: "Cek kesiapan panen dan tawarkan bawang merah dari petak BRB-BLK-11.",
  trace_logs: [
    {
      step: "fetch_ndvi_timeseries",
      status: "ok",
      timestamp: "2026-12-24T20:15:01+07:00",
      summary:
        "Mengambil observasi NDVI untuk BRB-BLK-11 (Sidamulya). Tutupan awan rata-rata 62%.",
    },
    {
      step: "predict_harvest_stats",
      status: "warning",
      timestamp: "2026-12-24T20:15:02+07:00",
      summary:
        "Interval ketidakpastian ±6.8 hari (> ambang batas 3.0 hari). Penawaran diblokir.",
    },
  ],
  forecast: {
    plot_id: "11111111-1111-4111-8111-111111111111",
    plot_code: "BRB-BLK-11",
    plot_name: "Petak Sidamulya Selatan (Noisy)",
    commodity: "bawang_merah",
    harvest_date: "2027-01-03",
    harvest_window_days: 6.8,
    volume_kg: 950,
    volume_ci_low_kg: 520,
    volume_ci_high_kg: 1380,
    uncertainty_score: 0.64,
    is_reliable: false,
  },
  allocations: [],
  route_geojson: null,
  uncertainty_alert: {
    reason:
      "Lebar interval prediksi (±6.8 hari) melebihi ambang aman (±3.0 hari) akibat derau awan pada citra Sentinel-2.",
    action_required: "field_verification",
    ticket_code: "VER-20261224-011",
    checklist: [
      "Cek fisik leher batang (rebah >60%) di Petak BRB-BLK-11",
      "Ukur sampel berat umbi pada 3 titik acak",
    ],
  },
  buyer_replies: [],
  final_order: null,
};

// Skenario C: Menunggu Gate 2 (balasan pembeli sudah masuk & draf pesanan siap dikunci)
export const mockRunGate2: AgentRunResponse = {
  run_id: "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
  thread_id: "thread-9b1deb4d",
  status: "waiting_gate_2",
  goal: "Bawang merah kami di klaster Wanasari-Bulakamba siap panen kapan dan jual ke siapa dengan margin terbaik?",
  trace_logs: [
    ...mockRunGate1.trace_logs,
    {
      step: "dispatch_offers_gate_1",
      status: "ok",
      timestamp: "2026-12-24T20:12:15+07:00",
      summary:
        "Penawaran disetujui admin Gate 1 dan dikirim ke 2 pembeli (RM Sate Blengong Rp34.000/kg, Katering Bahari Rp34.000/kg).",
    },
    {
      step: "process_buyer_replies",
      status: "ok",
      timestamp: "2026-12-24T20:16:40+07:00",
      summary:
        "2 pembeli menerima penawaran dengan total 850 kg (Rp28.900.000). Draf pesanan menunggu konfirmasi Gate 2.",
    },
  ],
  forecast: mockRunGate1.forecast,
  allocations: [
    {
      buyer_id: "22222222-2222-4222-8222-222222222201",
      buyer_name: "RM Sate Blengong & Katering Brebes",
      buyer_type: "restoran",
      allocated_kg: 350,
      offer_price_per_kg: 34000,
      distance_km: 6.8,
      est_logistics_cost: 115000,
      est_net_margin: 11785000,
    },
    {
      buyer_id: "22222222-2222-4222-8222-222222222202",
      buyer_name: "Katering Bahari Tegal",
      buyer_type: "katering",
      allocated_kg: 500,
      offer_price_per_kg: 34000,
      distance_km: 17.4,
      est_logistics_cost: 260000,
      est_net_margin: 16740000,
    },
  ],
  route_geojson: mockRunGate1.route_geojson,
  uncertainty_alert: null,
  buyer_replies: [
    {
      buyer_id: "22222222-2222-4222-8222-222222222201",
      buyer_name: "RM Sate Blengong & Katering Brebes",
      action: "accept",
      agreed_kg: 350,
      agreed_price_per_kg: 34000,
      buyer_note: "Setuju, kirim sebelum jam 09.00 WIB.",
      replied_at: "2026-12-24T20:15:20+07:00",
    },
    {
      buyer_id: "22222222-2222-4222-8222-222222222202",
      buyer_name: "Katering Bahari Tegal",
      action: "accept",
      agreed_kg: 500,
      agreed_price_per_kg: 34000,
      buyer_note: "Cocok, kemas karung jaring 25 kg.",
      replied_at: "2026-12-24T20:16:35+07:00",
    },
  ],
  final_order: {
    order_code: "DRAFT-BRB-20261229-001",
    locked_at: "",
    total_volume_kg: 850,
    total_value_idr: 28900000,
    items: [
      {
        buyer_id: "22222222-2222-4222-8222-222222222201",
        buyer_name: "RM Sate Blengong & Katering Brebes",
        agreed_kg: 350,
        agreed_price_per_kg: 34000,
      },
      {
        buyer_id: "22222222-2222-4222-8222-222222222202",
        buyer_name: "Katering Bahari Tegal",
        agreed_kg: 500,
        agreed_price_per_kg: 34000,
      },
    ],
  },
};

// Skenario C-Single: Demo utama 1 pembeli sintetis (1 balasan -> waiting_gate_2)
export const mockRunGate2SingleBuyer: AgentRunResponse = {
  run_id: "7e4c1a90-5d2b-4f8a-9c31-1a2b3c4d5e6f",
  thread_id: "thread-7e4c1a90",
  status: "waiting_gate_2",
  goal: "Bawang merah kami di petak BRB-WNS-01 siap panen kapan dan tawarkan ke pembeli restoran prioritas di Brebes.",
  trace_logs: [
    mockRunGate1.trace_logs[0],
    mockRunGate1.trace_logs[1],
    {
      step: "match_buyers_and_route",
      status: "ok",
      timestamp: "2026-12-24T20:10:03+07:00",
      summary:
        "Memilih 1 pembeli prioritas terdekat di Brebes (RM Sate Blengong & Katering Brebes) via OSRM.",
    },
    {
      step: "dispatch_offers_gate_1",
      status: "ok",
      timestamp: "2026-12-24T20:12:15+07:00",
      summary:
        "Penawaran disetujui admin Gate 1 dan dikirim ke 1 pembeli (RM Sate Blengong Rp34.000/kg, 350 kg).",
    },
    {
      step: "process_buyer_replies",
      status: "ok",
      timestamp: "2026-12-24T20:15:22+07:00",
      summary:
        "1 balasan pembeli diterima (350 kg, Rp11.900.000). Status berpindah ke waiting_gate_2.",
    },
  ],
  forecast: mockRunGate1.forecast,
  allocations: [
    {
      buyer_id: "22222222-2222-4222-8222-222222222201",
      buyer_name: "RM Sate Blengong & Katering Brebes",
      buyer_type: "restoran",
      allocated_kg: 350,
      offer_price_per_kg: 34000,
      distance_km: 6.8,
      est_logistics_cost: 115000,
      est_net_margin: 11785000,
    },
  ],
  route_geojson: {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        geometry: {
          type: "LineString",
          coordinates: [
            [108.9923, -6.8833],
            [109.0421, -6.8732],
          ],
        },
        properties: {
          total_distance_km: 6.8,
          est_duration_min: 14,
          routing_source: "osrm",
        },
      },
    ],
  },
  uncertainty_alert: null,
  buyer_replies: [
    {
      buyer_id: "22222222-2222-4222-8222-222222222201",
      buyer_name: "RM Sate Blengong & Katering Brebes",
      action: "accept",
      agreed_kg: 350,
      agreed_price_per_kg: 34000,
      buyer_note: "Setuju, kirim sebelum jam 09.00 WIB.",
      replied_at: "2026-12-24T20:15:20+07:00",
    },
  ],
  final_order: {
    order_code: "DRAFT-BRB-20261229-S01",
    locked_at: "",
    total_volume_kg: 350,
    total_value_idr: 11900000,
    items: [
      {
        buyer_id: "22222222-2222-4222-8222-222222222201",
        buyer_name: "RM Sate Blengong & Katering Brebes",
        agreed_kg: 350,
        agreed_price_per_kg: 34000,
      },
    ],
  },
};

export const mockApproveGate1Response: ApproveGate1Response = {
  run_id: "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
  status: "waiting_buyer",
  offers_dispatched: 2,
  buyer_portal_url: "/buyer-reply/9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
  dispatched_at: "2026-12-24T20:12:15+07:00",
};

export const mockApproveGate2Response: ApproveGate2Response = {
  run_id: "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
  status: "completed",
  final_order: {
    order_code: "ORD-BRB-20261229-001",
    locked_at: "2026-12-24T20:18:00+07:00",
    total_volume_kg: 850,
    total_value_idr: 28900000,
    items: [
      {
        buyer_id: "22222222-2222-4222-8222-222222222201",
        buyer_name: "RM Sate Blengong & Katering Brebes",
        agreed_kg: 350,
        agreed_price_per_kg: 34000,
      },
      {
        buyer_id: "22222222-2222-4222-8222-222222222202",
        buyer_name: "Katering Bahari Tegal",
        agreed_kg: 500,
        agreed_price_per_kg: 34000,
      },
    ],
  },
};

export const mockBuyerWebhookResponse: BuyerWebhookResponse = {
  run_id: "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
  status: "waiting_gate_2",
  message:
    "Balasan pembeli diterima. Draf pesanan menunggu persetujuan Gate 2.",
};
