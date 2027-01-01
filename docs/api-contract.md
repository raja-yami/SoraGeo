# API Contract — Sora (SoraGeo)

Dokumen ini menjadi kesepakatan tunggal antara **Backend (FastAPI + LangGraph)** dan **Frontend (Next.js + MapLibre)**. Tipe di frontend ada di `frontend/src/types/contract.ts`.

- **Base URL (Lokal):** `http://localhost:8000`
- **Format:** `application/json`
- **Standar Koordinat GeoJSON / MapLibre / PostGIS:** `[longitude, latitude]` (WGS84 / EPSG:4326).
- **Wilayah Pilot:** Kabupaten Brebes (Klaster Wanasari & Bulakamba — Klampok, Sawojajar, Luwungragi; pusat `[109.0, -6.852]`).
- **Komoditas Default:** `bawang_merah` (*Allium cepa* var. *ascalonicum*).

---

## 1. Siklus Status Agent Run (`status`)

| Status | Makna | Aksi Berikutnya di UI |
| :--- | :--- | :--- |
| `running` | Agen sedang memanggil tool & menghitung | Tampilkan spinner & polling `GET /api/agent/runs/{run_id}` |
| `waiting_gate_1` | Agen berhenti di `interrupt()` Gate 1 | Buka panel **ApprovalGate1** (review/edit alokasi & harga) |
| `rejected_uncertainty` | Penawaran ditahan: interval ketidakpastian panen terlalu lebar, data NDVI kurang, atau tanggal perkiraan panen sudah lewat (dicek saat draf dibuat dan saat Gate 1 disetujui) | Tampilkan peringatan guardrail & tiket verifikasi lapangan |
| `waiting_buyer` | Penawaran sudah dikirim, menunggu balasan **semua** pembeli | Tampilkan panel **BuyerOffersPanel** (tautan tiap pembeli + tombol lanjut) |
| `waiting_gate_2` | Semua pembeli membalas, atau admin memilih lanjut | Buka panel **ApprovalGate2** (konfirmasi penguncian pesanan) |
| `completed` | Pesanan dikunci final | Tampilkan ringkasan pesanan & kode `order_code` |
| `cancelled` | Dibatalkan admin di Gate 1 atau Gate 2 | Tampilkan status batal |

---

## 2. Geospatial & Reference Data (`routes_geo.py`)

### `GET /api/geo/plots`
Mengambil seluruh poligon petak lahan (12 petak pilot) beserta ringkasan NDVI terbaru untuk dirender di MapLibre.

**Response `200 OK`:**
```json
{
  "type": "FeatureCollection",
  "features": [
    {
      "type": "Feature",
      "geometry": {
        "type": "Polygon",
        "coordinates": [
          [
            [108.993782, -6.860892],
            [108.994794, -6.861112],
            [108.994998, -6.860148],
            [108.994008, -6.859911],
            [108.993782, -6.860892]
          ]
        ]
      },
      "properties": {
        "id": "11111111-1111-4111-8111-111111111101",
        "code": "BRB-WNS-01",
        "name": "Petak Klampok Utara 1",
        "village": "Klampok",
        "district": "Wanasari",
        "commodity": "bawang_merah",
        "area_ha": 1.25,
        "latest_ndvi": 0.485,
        "latest_obs_date": "2026-12-26",
        "is_noisy_demo": false,
        "est_harvest_date": "2027-01-11"
      }
    }
  ]
}
```
*(`est_harvest_date` adalah hasil model yang sama dengan yang dipakai agen, dan `null` bila intervalnya melebihi ambang.)*

### `GET /api/geo/plots/{plot_code}/ndvi`
Pengamatan NDVI satu petak dan kurva hasil fit. Dipakai dashboard untuk menggambar grafik di bawah tanggal panen.

**Response `200 OK`** (daftarnya dipotong):
```json
{
  "plot_code": "BRB-WNS-01",
  "source": "simulasi",
  "observations": [
    { "date": "2026-12-21", "ndvi": 0.516, "quality_flag": "good" },
    { "date": "2026-12-26", "ndvi": 0.485, "quality_flag": "good" }
  ],
  "curve": [
    { "date": "2026-12-26", "ndvi": 0.5 },
    { "date": "2026-12-27", "ndvi": 0.495 }
  ],
  "harvest_date": "2027-01-11",
  "harvest_window_days": 1.5,
  "is_reliable": true
}
```
*(`source` bernilai `simulasi` atau `sentinel-2`. `curve` kosong dan `harvest_date` `null` bila datanya belum cukup. Petak yang tidak ada dibalas 404 `PLOT_NOT_FOUND`.)*

### `GET /api/geo/buyers`
Mengambil titik pembeli OSM (warung, katering, restoran, pasar di koridor Brebes–Tegal–Slawi).

**Query Params (opsional):** `?radius_km=25&buyer_type=restoran`

**Response `200 OK`:**
```json
{
  "type": "FeatureCollection",
  "features": [
    {
      "type": "Feature",
      "geometry": {
        "type": "Point",
        "coordinates": [109.0421, -6.8732]
      },
      "properties": {
        "id": "22222222-2222-4222-8222-222222222201",
        "osm_id": null,
        "name": "RM Sate Blengong & Katering Brebes",
        "buyer_type": "restoran",
        "city": "Brebes",
        "demand_kg_per_week": 350,
        "max_price_per_kg": 34500,
        "contact_channel": "email",
        "contact_value": "pengadaan@rmbrebes.demo"
      }
    }
  ]
}
```

### `GET /api/geo/market-prices`
Mengambil harga pasar referensi terbaru (dengan *fallback cache* di PostgreSQL).

**Query Params (opsional):** `?commodity=bawang_merah`

**Response `200 OK`:**
```json
{
  "commodity": "bawang_merah",
  "region": "Brebes - Wanasari/Bulakamba",
  "reference_price_per_kg": 32000,
  "price_range": { "min": 29500, "max": 35000 },
  "source": "data contoh",
  "recorded_at": "2026-12-24T08:00:00+07:00",
  "is_fallback_cache": true
}
```

---

## 3. Agentic Workflow & Dual HITL (`routes_agent.py`)

### `POST /api/agent/runs`
Memulai eksekusi agen dari tujuan berbahasa natural. Backend menjalankan LangGraph hingga berhenti di `waiting_gate_1` atau ditolak otomatis di `rejected_uncertainty`.

**Request Body:**
```json
{
  "goal": "Bawang merah kami di klaster Wanasari-Bulakamba siap panen kapan dan jual ke siapa dengan margin terbaik?",
  "plot_codes": ["BRB-WNS-01"]
}
```
*(Catatan: `plot_codes` opsional. Jika kosong, agen memilih dari petak, desa, atau nama yang disebut di `goal`. Kalau tidak ada yang disebut, agen memilih panen terdekat yang masih minimal 3 hari lagi.)*

Tujuan yang tidak bisa dikerjakan dibalas `422` dengan `error_code` `GOAL_REJECTED` dan `detail.reason` berisi `off_topic`, `other_commodity`, atau `unknown_plot`. `message`-nya siap ditampilkan, dan tidak ada run yang tersimpan.

**Response `200 OK` — Skenario 1 (Lolos ke Gate 1):**
```json
{
  "run_id": "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
  "thread_id": "thread-9b1deb4d",
  "status": "waiting_gate_1",
  "goal": "Bawang merah kami di klaster Wanasari-Bulakamba siap panen kapan dan jual ke siapa dengan margin terbaik?",
  "trace_logs": [
    {
      "step": "fetch_ndvi_timeseries",
      "status": "ok",
      "timestamp": "2026-12-24T20:10:01+07:00",
      "summary": "Planner Gemini memilih petak BRB-WNS-01 setelah 4 pemanggilan tool. Mengambil 16 observasi NDVI simulasi untuk petak BRB-WNS-01 (Klampok). Tutupan awan 0% observasi."
    },
    {
      "step": "predict_harvest_stats",
      "status": "ok",
      "timestamp": "2026-12-24T20:10:02+07:00",
      "summary": "Estimasi panen 29 Desember 2026 (±1,4 hari, CI 95%), volume 1.200 kg. Lolos ambang ketidakpastian ±3 hari."
    },
    {
      "step": "match_buyers_and_route",
      "status": "ok",
      "timestamp": "2026-12-24T20:10:03+07:00",
      "summary": "Memilih 3 pembeli optimal di koridor Brebes-Tegal via OSRM."
    }
  ],
  "forecast": {
    "plot_id": "11111111-1111-4111-8111-111111111101",
    "plot_code": "BRB-WNS-01",
    "plot_name": "Petak Klampok Utara 1",
    "commodity": "bawang_merah",
    "harvest_date": "2026-12-29",
    "harvest_window_days": 1.4,
    "volume_kg": 1200,
    "volume_ci_low_kg": 1090,
    "volume_ci_high_kg": 1310,
    "uncertainty_score": 0.14,
    "is_reliable": true
  },
  "allocations": [
    {
      "buyer_id": "22222222-2222-4222-8222-222222222201",
      "buyer_name": "RM Sate Blengong & Katering Brebes",
      "buyer_type": "restoran",
      "allocated_kg": 350,
      "offer_price_per_kg": 33500,
      "distance_km": 8.0,
      "est_logistics_cost": 115000,
      "est_net_margin": 11610000
    },
    {
      "buyer_id": "22222222-2222-4222-8222-222222222202",
      "buyer_name": "Katering Bahari Tegal",
      "buyer_type": "katering",
      "allocated_kg": 500,
      "offer_price_per_kg": 34000,
      "distance_km": 16.9,
      "est_logistics_cost": 260000,
      "est_net_margin": 16740000
    }
  ],
  "route_geojson": {
    "type": "FeatureCollection",
    "features": [
      {
        "type": "Feature",
        "geometry": {
          "type": "LineString",
          "coordinates": [
            [108.99073, -6.86332],
            [109.0421, -6.8732],
            [109.1255, -6.8694]
          ]
        },
        "properties": {
          "total_distance_km": 19.1,
          "est_duration_min": 16,
          "routing_source": "osrm"
        }
      }
    ]
  },
  "uncertainty_alert": null,
  "buyer_replies": [],
  "final_order": null
}
```

**Response `200 OK` — Skenario 2 (Ditolak oleh Guardrail Ketidakpastian):**
```json
{
  "run_id": "4c8a1f20-9a11-4d2e-8c1a-77f01a229901",
  "thread_id": "thread-4c8a1f20",
  "status": "rejected_uncertainty",
  "goal": "Cek kesiapan panen dan tawarkan bawang merah dari petak BRB-BLK-11.",
  "trace_logs": [
    {
      "step": "fetch_ndvi_timeseries",
      "status": "ok",
      "timestamp": "2026-12-24T20:15:01+07:00",
      "summary": "Mengambil observasi NDVI untuk BRB-BLK-11 (Luwungragi). Tutupan awan rata-rata 62%."
    },
    {
      "step": "predict_harvest_stats",
      "status": "warning",
      "timestamp": "2026-12-24T20:15:02+07:00",
      "summary": "Interval ketidakpastian ±6,8 hari, melebihi ambang ±3 hari. Penawaran diblokir."
    }
  ],
  "forecast": {
    "plot_id": "11111111-1111-4111-8111-111111111111",
    "plot_code": "BRB-BLK-11",
    "plot_name": "Petak Luwungragi Selatan 3",
    "commodity": "bawang_merah",
    "harvest_date": "2027-01-03",
    "harvest_window_days": 6.8,
    "volume_kg": 950,
    "volume_ci_low_kg": 520,
    "volume_ci_high_kg": 1380,
    "uncertainty_score": 0.64,
    "is_reliable": false
  },
  "allocations": [],
  "route_geojson": null,
  "uncertainty_alert": {
    "reason": "Lebar interval prediksi (±6,8 hari) melebihi ambang aman (±3 hari) akibat derau awan pada NDVI simulasi (62% observasi berawan).",
    "action_required": "field_verification",
    "ticket_code": "VER-20261224-011",
    "checklist": [
      "Cek fisik leher batang (rebah >60%) di Petak BRB-BLK-11",
      "Ukur sampel berat umbi pada 3 titik acak"
    ]
  },
  "buyer_replies": [],
  "final_order": null
}
```

**Penilaian tanggal panen (sebelum memilih pembeli):** untuk forecast yang lolos ambang ketidakpastian, backend menghitung sisa hari `d`, yaitu `harvest_date` dikurangi tanggal hari ini (WIB).

| Sisa hari `d` | Hasil |
| :--- | :--- |
| Kurang dari 0 (tanggal perkiraan sudah lewat) | `rejected_uncertainty` dengan bentuk Skenario 2. `allocations` kosong, `route_geojson` `null`, dan tiket verifikasi lapangan terbit. Entri terakhir `trace_logs` adalah `predict_harvest_stats` berstatus `warning` |
| 0–2 hari | Tetap ke `waiting_gate_1`. Entri `predict_harvest_stats` berstatus `warning` dan memuat peringatan bahwa waktu balas pembeli kurang dari 3 hari (penawaran berlaku 72 jam) |
| 3 hari atau lebih | Sama dengan Skenario 1 |

Pada penahanan karena tanggal lewat, `forecast` tetap terisi dengan `is_reliable` `true`. Yang berbeda dari Skenario 2 adalah isi `uncertainty_alert` (potongan respons, kunci lain sama dengan Skenario 2):

```json
{
  "status": "rejected_uncertainty",
  "allocations": [],
  "route_geojson": null,
  "uncertainty_alert": {
    "reason": "Perkiraan panen petak BRB-WNS-05 jatuh pada 30 Desember 2026, sudah lewat 3 hari dari hari ini (2 Januari 2027). Belum diketahui apakah bawangnya sudah dipanen, masih di lahan, atau sudah terjual, jadi penawaran ditahan sampai dicek.",
    "action_required": "field_verification",
    "ticket_code": "VER-20270102-005",
    "checklist": [
      "Pastikan bawang di Petak BRB-WNS-05 masih di lahan dan belum terjual",
      "Bila masih di lahan, cek fisik leher batang (rebah >60%) dan ukur sampel berat umbi pada 3 titik acak",
      "Catat tanggal panen sebenarnya untuk memperbaiki data petak"
    ]
  }
}
```

Tanggal yang sudah lewat tidak berarti bawang sudah dipanen atau terjual. Statusnya belum diketahui, jadi perlu dicek di lapangan.

`rejected_uncertainty` punya tiga penyebab. Ketiganya dibedakan lewat `uncertainty_alert.reason`:

| Penyebab | Kondisi | Awal `reason` |
| :--- | :--- | :--- |
| Data NDVI kurang | `forecast` `null` | `Observasi NDVI petak … belum cukup untuk memperkirakan tanggal panen.` |
| Ketidakpastian statistik | `forecast.is_reliable` `false` | `Lebar interval prediksi (±… hari) melebihi ambang aman (±3 hari) …` |
| Tanggal perkiraan panen sudah lewat | `forecast.is_reliable` `true` dan `d` kurang dari 0 | `Perkiraan panen petak … jatuh pada …` (saat draf dibuat) atau `Gate 1 disetujui pada …` (saat Gate 1, lihat `approve-gate-1`) |

Ambang ketidakpastian diperiksa lebih dulu. Petak yang intervalnya terlalu lebar selalu mendapat alasan statistik, berapa pun sisa harinya. Tiket memakai tanggal hari ini (WIB) dan dua digit terakhir kode petak. Tidak ada status, kode galat, kunci respons, atau nama step `trace_logs` baru.

---

### `GET /api/agent/runs/{run_id}`
Status berasal dari checkpoint sesuai ID run dan thread. GET dan kedua keputusan memakai kunci advisory PostgreSQL per run yang sama dengan kelanjutan balasan. Bila salinan `agent_runs` tertinggal, GET mencoba memperbaruinya. Tanpa checkpoint, GET membalas 404. Bila gerbang tidak memiliki satu interrupt yang sesuai atau salinan menunjukkan tahap lebih lanjut, jangan kirim ulang keputusan. Periksa status lagi setelah konflik 409.

POST pembuatan run menerima `request_id` opsional berupa UUID acak baru per operasi. UUID ini menjadi `run_id`, sehingga klien dapat memeriksa GET setelah kehilangan respons. Selama checkpoint tersedia, pengulangan ID dengan tujuan dan daftar petak yang sama mengembalikan status terkini tanpa memulai graf lagi. Perubahan tujuan atau daftar petak dengan ID itu menghasilkan 409. Penolakan `GOAL_REJECTED` tetap menghapus run dan checkpoint. Setiap proses mengingat maksimal 1.024 ID penolakan terakhir beserta sidik masukan dan alasan. Selama masih diingat, pengulangan identik menerima 422 tanpa menjalankan planner lagi dan masukan berbeda menerima 409. Sesudah restart, penggusuran entri atau pindah proses, permintaan bisa dinilai ulang. Gunakan UUID baru setelah memperbaiki tujuan. Batas laju permintaan tetap berlaku. Klien lama boleh menghilangkan ID.

Respons pembuatan dan GET menambah `logistics_params` berisi `capacity_kg`, `handling_cost_per_kg` dan `freight_cost_per_kg_km` dari graf aktif. Gate 1 memeriksa total akhir termasuk baris yang tidak diedit. Kelebihan kapasitas menghasilkan 422 `ALLOCATION_ABOVE_CAPACITY` sebelum pengiriman. Pembulatan rupiah mengikuti Python, dengan nilai tepat setengah menuju bilangan genap. Nilai pesanan dibulatkan sesudah penjumlahan.

Tidak ada migrasi tabel atau perubahan format checkpoint. Untuk kembali ke versi sebelumnya, selesaikan pemeriksaan operasi tertunda dahulu lalu pulihkan pasangan aplikasi lama. Klien lama tidak memiliki pemulihan berbasis ID permintaan dan server lama tidak menegakkan batas armada saat edit.

**Response `200 OK`:** Struktur objek identik dengan response `POST /api/agent/runs` (dengan `buyer_replies` dan `final_order` terisi sesuai tahap).

> **Kapan pindah ke Gate 2:** setelah semua pembeli yang ditawari membalas, atau saat admin menekan lanjut (`POST /api/agent/runs/{run_id}/continue`). Dengan 1 pembeli, 1 balasan langsung memindahkan run ke `waiting_gate_2`. Selama belum lengkap, `status` tetap `waiting_buyer` dan status tiap pembeli dibaca dari `GET /api/agent/runs/{run_id}/offers`.

---

### `POST /api/agent/runs/{run_id}/approve-gate-1`
Keputusan Admin pada **Gate 1** (`Command(resume=...)` di LangGraph). Admin dapat menyetujui langsung, mengedit volume/harga, atau membatalkan sebelum *webhook*/email penawaran dikirim.

**Request Body:**
```json
{
  "decision": "approve",
  "admin_note": "Prioritaskan Katering Bahari, naikkan harga RM Brebes Rp500/kg.",
  "edited_allocations": [
    {
      "buyer_id": "22222222-2222-4222-8222-222222222201",
      "allocated_kg": 350,
      "offer_price_per_kg": 34000
    },
    {
      "buyer_id": "22222222-2222-4222-8222-222222222202",
      "allocated_kg": 500,
      "offer_price_per_kg": 34000
    }
  ]
}
```
*(Nilai `decision`: `"approve"` | `"reject"`. `allocated_kg` 0 mengeluarkan pembeli itu dari penawaran, asal masih ada pembeli lain. Jumlah totalnya tidak boleh melebihi `volume_ci_high_kg`.)*

*(`buyer_portal_url` hanya tautan pembeli pertama, peninggalan kontrak lama. Pakai `offers`.)*

**Response `200 OK`:**
```json
{
  "run_id": "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
  "status": "waiting_buyer",
  "offers_dispatched": 2,
  "buyer_portal_url": "/buyer-reply/Zk3vQ1n8sYpX0aBcDeFgHiJkLmNoPqRs",
  "offers": [
    {
      "buyer_id": "22222222-2222-4222-8222-222222222201",
      "buyer_name": "RM Sate Blengong & Katering Brebes",
      "portal_path": "/buyer-reply/Zk3vQ1n8sYpX0aBcDeFgHiJkLmNoPqRs",
      "notified": true
    },
    {
      "buyer_id": "22222222-2222-4222-8222-222222222202",
      "buyer_name": "Katering Bahari Tegal",
      "portal_path": "/buyer-reply/u7TtW2m5xErY9zAbCdEfGhIjKlMnOpQr",
      "notified": true
    }
  ],
  "dispatched_at": "2026-12-24T20:12:15+07:00"
}
```

Kalau keputusannya `reject`, tidak ada penawaran yang dikirim: `offers` kosong, `buyer_portal_url` dan `dispatched_at` bernilai `null`.

**Tanggal panen dinilai ulang saat Gate 1 disetujui.** Sesudah `decision` `approve`, backend menghitung ulang sisa hari `d` dengan tanggal saat persetujuan diproses (WIB), juga bila server sempat restart. Bila `d` kurang dari 0, penawaran tidak dibuat dan notifikasi Telegram tidak dikirim. Run berakhir di `rejected_uncertainty`, dan responsnya tetap `200`:

```json
{
  "run_id": "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
  "status": "rejected_uncertainty",
  "offers_dispatched": 0,
  "buyer_portal_url": null,
  "offers": [],
  "dispatched_at": null
}
```

Alasan dan tiketnya dibaca dari `GET /api/agent/runs/{run_id}`. Di sana `allocations` kosong, `route_geojson` `null`, entri terakhir `trace_logs` adalah `dispatch_offers_gate_1` berstatus `warning`, dan `uncertainty_alert` memakai checklist yang sama dengan penahanan saat draf. Contoh awal `reason`: `Gate 1 disetujui pada 17 Januari 2027, tetapi perkiraan panen petak BRB-WNS-01 (11 Januari 2027) sudah lewat 6 hari.` Permintaan Gate 1 atau Gate 2 berikutnya untuk run itu dibalas `409` `INVALID_STATE_TRANSITION`.

Bila panen 0–2 hari lagi saat disetujui, penawaran tetap dikirim seperti biasa. Keputusan `reject` selalu membatalkan run (`cancelled`), berapa pun sisa harinya. Gate 2 tidak menilai tanggal panen lagi.

---

### `POST /api/agent/runs/{run_id}/approve-gate-2`
Keputusan Admin pada **Gate 2** setelah balasan pembeli terkumpul. Menyetujui ini akan mengunci pesanan secara permanen. Isi pesanan diambil dari `buyer_replies` dengan `action` `accept` atau `counter`.

**Request Body:**
```json
{
  "decision": "confirm_order",
  "admin_note": "Siap kirim pagi tanggal 29 Desember.",
  "excluded_buyer_ids": []
}
```
*(Nilai `decision`: `"confirm_order"` | `"cancel"`. `excluded_buyer_ids` opsional, untuk pembeli yang tawarannya tidak diterima admin. Kalau tidak ada pembeli yang tersisa, tombol konfirmasi dinonaktifkan dan admin hanya bisa membatalkan.)*

**Response `200 OK`:**
```json
{
  "run_id": "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
  "status": "completed",
  "final_order": {
    "order_code": "ORD-BRB-20261229-001",
    "locked_at": "2026-12-24T20:18:00+07:00",
    "total_volume_kg": 850,
    "total_value_idr": 28900000,
    "items": [
      {
        "buyer_id": "22222222-2222-4222-8222-222222222201",
        "buyer_name": "RM Sate Blengong & Katering Brebes",
        "agreed_kg": 350,
        "agreed_price_per_kg": 34000
      },
      {
        "buyer_id": "22222222-2222-4222-8222-222222222202",
        "buyer_name": "Katering Bahari Tegal",
        "agreed_kg": 500,
        "agreed_price_per_kg": 34000
      }
    ]
  }
}
```

---

## 4. Penawaran dan Balasan Pembeli (`routes_offers.py`, `routes_webhook.py`)

Satu run bisa punya beberapa pembeli. Tiap pembeli mendapat **token acak sendiri**, dan token itu satu-satunya kunci untuk melihat atau menjawab penawarannya. `run_id` tidak pernah dikirim ke pembeli, karena `GET /api/agent/runs/{run_id}` memuat margin dan daftar pembeli lain.

Aturan:
- Run tetap `waiting_buyer` sampai semua pembeli membalas, atau admin memanggil `POST /api/agent/runs/{run_id}/continue`.
- Satu balasan per penawaran. Mengirim balasan yang sama dua kali aman dan tetap membalas `200`.
- Pada `accept`, volume dan harga diambil dari penawaran di database. Angka dari browser diabaikan.
- Pada `counter`, `agreed_kg` tidak boleh melebihi jatah pembeli itu, karena sisa stok sudah ditawarkan ke pembeli lain.

### `GET /api/offers/{token}`
Dipakai portal `/buyer-reply/[token]`. Hanya berisi penawaran untuk pembeli itu.

**Response `200 OK`:**
```json
{
  "buyer_name": "RM Sate Blengong & Katering Brebes",
  "commodity": "bawang_merah",
  "harvest_date": "2026-12-29",
  "offered_kg": 350,
  "offered_price_per_kg": 34000,
  "expires_at": "2026-12-27T20:12:15+07:00",
  "state": "open",
  "reply": null
}
```
*(Nilai `state`: `"open"` | `"replied"` | `"closed"` | `"expired"`)*

### `POST /api/webhooks/buyer-reply`
Menyimpan balasan. Balasan terakhir melanjutkan agen ke `waiting_gate_2` di latar, jadi status run bisa tetap `waiting_buyer` sesaat setelah jawaban ini diterima.

**Request Body:**
```json
{
  "offer_token": "Zk3vQ1n8sYpX0aBcDeFgHiJkLmNoPqRs",
  "action": "counter",
  "agreed_kg": 300,
  "agreed_price_per_kg": 33000,
  "buyer_note": "Kirim sebelum jam 09.00 WIB."
}
```
*(Nilai `action`: `"accept"` | `"counter"` | `"decline"`. `agreed_kg` dan `agreed_price_per_kg` wajib hanya untuk `counter`, dengan `agreed_kg` paling sedikit 0,01 dan paling banyak `offered_kg`. `buyer_note` maksimal 300 karakter.)*

**Response `200 OK`:**
```json
{
  "message": "Tawaran terkirim. Koperasi akan memeriksanya.",
  "offer": {
    "buyer_name": "RM Sate Blengong & Katering Brebes",
    "commodity": "bawang_merah",
    "harvest_date": "2026-12-29",
    "offered_kg": 350,
    "offered_price_per_kg": 34000,
    "expires_at": "2026-12-27T20:12:15+07:00",
    "state": "replied",
    "reply": {
      "action": "counter",
      "agreed_kg": 300,
      "agreed_price_per_kg": 33000,
      "buyer_note": "Kirim sebelum jam 09.00 WIB.",
      "replied_at": "2026-12-24T20:15:20+07:00"
    }
  }
}
```

### `GET /api/agent/runs/{run_id}/offers`
Dipakai dashboard admin saat `waiting_buyer` (*polling*).

**Response `200 OK`:**
```json
{
  "run_id": "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
  "total_count": 2,
  "replied_count": 1,
  "can_continue": true,
  "offers": [
    {
      "buyer_id": "22222222-2222-4222-8222-222222222201",
      "buyer_name": "RM Sate Blengong & Katering Brebes",
      "offered_kg": 350,
      "offered_price_per_kg": 34000,
      "portal_path": "/buyer-reply/Zk3vQ1n8sYpX0aBcDeFgHiJkLmNoPqRs",
      "notified": true,
      "reply": null
    }
  ]
}
```

### `POST /api/agent/runs/{run_id}/continue`
Admin lanjut ke Gate 2 tanpa menunggu pembeli yang belum membalas. Penawaran yang belum dijawab ditutup. Tanpa *request body*. Juga dipakai untuk mencoba lagi bila server sempat gagal melanjutkan agen.

**Response `200 OK`:** sama dengan `GET /api/agent/runs/{run_id}/offers`, dengan `can_continue: false`.

---

## 5. Format Error Standar

Seluruh error `4xx` / `5xx` menggunakan bentuk JSON yang konsisten agar mudah ditangani di `frontend/src/lib/api.ts`:

```json
{
  "error_code": "INVALID_STATE_TRANSITION",
  "message": "Run ini tidak sedang menunggu persetujuan Gate 1.",
  "detail": { "current_status": "waiting_buyer" }
}
```

Kode status umum:
- `400 Bad Request`: Parameter tidak valid.
- `404 Not Found`: `run_id`, `plot_code`, atau token penawaran tidak ditemukan.
- `409 Conflict`: Aksi persetujuan/webhook tidak sesuai status run saat ini (`OFFER_ALREADY_REPLIED`, `OFFER_CLOSED`, `RUN_NOT_WAITING`).
- `410 Gone`: Batas waktu penawaran sudah lewat (`OFFER_EXPIRED`).
- `422 Unprocessable Entity`: Validasi payload gagal (`VALIDATION_ERROR`, `QUANTITY_ABOVE_OFFER`, `NO_ALLOCATIONS`, `INVALID_OFFER_PRICE`, `ALLOCATION_ABOVE_FORECAST`, `NO_ORDER_ITEMS`), atau tujuan tidak bisa dikerjakan (`GOAL_REJECTED`).
- `429 Too Many Requests`: Terlalu banyak run baru dari alamat yang sama (`RATE_LIMITED`).
- `503 Service Unavailable`: Database atau agen belum siap.
- `500 Internal Server Error`: Gangguan server / database (`INTERNAL_ERROR`).

`HTTPException` dari FastAPI juga dibungkus ke bentuk ini dengan `error_code` `HTTP_<status>`, misalnya `HTTP_404` untuk alamat yang tidak ada.