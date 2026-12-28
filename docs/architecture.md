# Arsitektur Agentic & Dual HITL

Dokumen ini merangkum alur kerja agentic **Sora (SoraGeo)** untuk kebutuhan proposal teknis Tech League 2026.

- **Wilayah Pilot:** Kabupaten Brebes (Klaster Wanasari & Bulakamba — Klampok, Sawojajar, Luwungragi; pusat `[109.0, -6.852]`)
- **Komoditas Default:** `bawang_merah` (*Allium cepa* var. *ascalonicum*)

> **Status:** Sesuai dengan `backend/app/agent/graph.py`.

## Arsitektur sistem

![Arsitektur sistem: dasbor dan halaman pembeli di Vercel, backend FastAPI di Railway, PostgreSQL dan PostGIS di Supabase](images/arsitektur.png)

Gemini hanya memilih petak dan jenis pembeli. Tanggal panen, jumlah, harga, jarak, dan ongkos kirim dihitung oleh kode. Pengiriman penawaran berjalan setelah pengurus menyetujui Gate 1, dan hanya bila tanggal perkiraan panennya belum lewat.

Pilihan petak Gemini diperiksa sekali oleh kode. Bila ada petak andal yang panennya lebih dekat, Gemini diberi tahu lalu memilih ulang. Pilihan keduanya diterima, karena tujuan pengurus bisa memakai ukuran lain, misalnya petak paling luas. Pemeriksaan ini dibuat karena Gemini beberapa kali salah membandingkan tanggal 12 petak saat diuji.

## Alur kerja pengguna

![Alur kerja pengurus, agen, dan pembeli](images/alur.png)

## Diagram Alur (LangGraph StateGraph + Dual HITL)

```mermaid
flowchart TD
    A["Input Tujuan (Operator Koperasi)\nPOST /api/agent/runs"] --> B["Planner Node (Gemini Function Calling)\nstatus: running"]
    B --> C["Tool Calls: NDVI, OSM Buyers, Market Prices"]
    C --> D["Quant: NDVI Curve Fitting & Prediction Interval"]
    D --> E{"Uncertainty Guardrail\n(Melebihi Threshold?)"}
    E -- "Ya (Noisy / Tinggi)" --> F["Blokir Penawaran & Buat Tiket field_verification\nstatus: rejected_uncertainty"]
    E -- "Tidak (Aman)" --> T{"Validasi Tanggal Panen #1\n(Sudah Lewat dari Hari Ini WIB?)"}
    T -- "Ya (Sudah Lewat)" --> F
    T -- "Tidak (Belum Lewat, Peringatan bila 0-2 Hari Lagi)" --> G["Optimizer Alokasi & Rute (OSRM + Fallback)"]
    G --> H["Approval Gate 1 (HITL Interrupt #1)\nstatus: waiting_gate_1"]
    H -- "reject" --> X["Dibatalkan\nstatus: cancelled"]
    H -- "approve" --> V{"Validasi Tanggal Panen #2\n(Sudah Lewat saat Disetujui?)"}
    V -- "Ya (Sudah Lewat)" --> R["Tahan Tanpa Penawaran & Buat Tiket field_verification\nstatus: rejected_uncertainty"]
    V -- "Tidak" --> I["Kirim Penawaran, 1 Token per Pembeli\nstatus: waiting_buyer"]
    I --> J["Webhook: POST /api/webhooks/buyer-reply"]
    J --> M{"Semua Membalas\natau Admin Lanjut?"}
    M -- "Belum" --> I
    M -- "Ya" --> K["Approval Gate 2 (HITL Interrupt #2)\nstatus: waiting_gate_2"]
    K -- "cancel" --> X
    K -- "confirm_order" --> L["Kunci Pesanan & Terbitkan order_code\nstatus: completed"]
```

## Siklus Status Agent Run
`running` → (`rejected_uncertainty` | `waiting_gate_1`) → (`cancelled` | `rejected_uncertainty` | `waiting_buyer`) → `waiting_gate_2` → (`cancelled` | `completed`).

`rejected_uncertainty` sesudah `waiting_gate_1` terjadi bila tanggal perkiraan panen sudah lewat saat Gate 1 disetujui.

## Komponen Kunci
- **State Persistence:** `PostgresSaver` menyimpan checkpoint graf sehingga eksekusi dapat dijeda dan dilanjutkan di dua interrupt gate.
- **Uncertainty Guardrail:** Conditional edge mendeteksi petak dengan lebar *prediction interval* NDVI tinggi (mis. `BRB-BLK-11` noisy pada seed). Jika melewati ambang aman, agen otomatis memblokir penawaran, mengubah status menjadi `rejected_uncertainty`, dan menerbitkan tiket verifikasi lapangan (`action_required: "field_verification"`, kode `VER-...`) tanpa melanjutkan ke Approval Gate 1.
- **Validasi Tanggal Panen:** Forecast yang lolos guardrail dinilai lagi dari sisa hari `d`, yaitu titik estimasi `harvest_date` dikurangi hari ini (WIB). Penilaiannya dilakukan fungsi murni di `backend/app/quant/sale_window.py` yang tidak membaca jam, database, atau jaringan. Bila `d` kurang dari 0, penawaran ditahan. Bila 0–2 hari, log memberi peringatan dan run tetap lanjut. Bila 3 hari atau lebih, alurnya sama seperti sebelumnya. Penilaian ini dijalankan di dua titik:
  - Validasi #1 di node `predict_harvest_stats`, sebelum alokasi pembeli. Tanggal yang sudah lewat diarahkan ke `uncertainty_guardrail`, jadi run berakhir di `rejected_uncertainty` tanpa Gate 1.
  - Validasi #2 di node `approval_gate_1`, sesudah admin menyetujui dan sebelum `dispatch_offers`. Saat di-resume, LangGraph menjalankan ulang node ini dari awal, jadi yang dipakai selalu tanggal saat persetujuan diproses, juga sesudah server restart. Bila sudah lewat, run berakhir di `rejected_uncertainty` tanpa penawaran dan tanpa notifikasi Telegram. Penolakan Gate 1 tetap membatalkan run, dan Gate 2 tidak menilai tanggal lagi.
  - Jam agen diberikan lewat `build_agent_graph(clock=...)`. Bawaannya `now_wib`, yang dicari ulang setiap kali jam dibaca, jadi tes bisa menyematkan tanggal. Tanggal di log, alasan, dan tiket berasal dari jam yang sama.
  - Penahanan memakai status, `uncertainty_alert`, dan nama step `trace_logs` yang sudah ada, jadi dashboard menampilkannya seperti penahanan karena data berawan. Alasannya ditulis berbeda dan tidak menyebut interval atau derau.
- **Menunggu Pembeli:** Node `await_buyer_replies` memakai `interrupt()` sebagai jeda, bukan sebagai gerbang persetujuan. Webhook melanjutkannya dengan id interrupt itu, sehingga balasan pembeli tidak bisa terbaca sebagai persetujuan Gate 2. Pengiriman penawaran tidak didaftarkan sebagai tool Gemini.
- **Dual Human-in-the-Loop:** Operator memvalidasi/mengedit estimasi & alokasi sebelum pengiriman penawaran (Gate 1, `POST /api/agent/runs/{run_id}/approve-gate-1`), lalu mengunci pesanan akhir setelah semua respon pembeli masuk melalui `POST /api/webhooks/buyer-reply` (Gate 2, `POST /api/agent/runs/{run_id}/approve-gate-2`).

Validasi tanggal panen tidak menggantikan pemeriksaan lain. Tabel ini memisahkan apa yang diperiksa di tiap tempat:

| Hal | Yang diperiksa | Tempat |
| --- | --- | --- |
| Ketidakpastian statistik | Lebar interval 95% tanggal panen, ambang ±3 hari | `backend/app/quant/ndvi_forecast.py` dan node `uncertainty_guardrail` |
| Kelayakan waktu jual | Sisa hari dari hari ini (WIB) ke tanggal perkiraan panen | `backend/app/quant/sale_window.py`, dipanggil di `predict_harvest_stats` dan `approval_gate_1` |
| Masa berlaku penawaran | 72 jam sejak penawaran dikirim. Balasan sesudahnya ditolak dengan `OFFER_EXPIRED` | `backend/app/offers/` |
| Ketersediaan hasil panen di lapangan | Belum ada datanya di sistem. Hanya bisa dipastikan lewat cek lapangan | Tiket `field_verification` |

Tanggal perkiraan yang sudah lewat tidak berarti bawang sudah dipanen atau terjual. Alasan penahanan menyebut bahwa statusnya belum diketahui dan perlu dicek.

## Model perkiraan panen

Kode ada di `backend/app/quant/ndvi_forecast.py`.

1. NDVI bawang merah naik di fase vegetatif, mendatar saat umbi terbentuk, lalu turun ketika daun menguning dan rebah. Bentuk itu ditulis sebagai kurva *double logistic*.
2. Untuk tiap petak, `scipy.optimize.curve_fit` mencari dua angka: tanggal panen dan tinggi kurva. Pengamatan berawan diberi bobot seperempat.
3. Interval 95% dihitung dari kovarians hasil fit. Kalau setengah lebarnya lebih dari 3 hari, penawaran ditahan.
4. Tanaman yang masih muda otomatis punya interval lebar, karena bagian kurva yang terlihat baru sedikit. Alasannya ditulis berbeda dari petak yang berawan.

| Parameter | Nilai | Sumber |
| --- | --- | --- |
| Umur panen | 60 HST | Bima Brebes, [J. Hort. Indonesia 16(3):174–180](https://doi.org/10.29244/jhi.16.3.174-180) |
| Fase tumbuh | vegetatif 21–35, umbi 36–50, pematangan 51–60 HST | [BPTP Kalimantan Barat, 2019](https://repository.pertanian.go.id/bitstreams/87d003ba-07d1-40a0-a07d-8d4487276930/download) |
| Bentuk kurva | lebar sisi naik 5,9 hari, sisi turun 5,0 hari, jarak antartitik tengah 29 hari | Median 5.584 siklus tanam pendek di citra Sentinel-2 Wanasari–Bulakamba, Juni–Oktober 2026 (`backend/scripts/calibrate_ndvi_template.py`) |
| Produktivitas | 10.230 kg/ha | Rata-rata Jawa Tengah 2023, BPS |

Jenis tanaman pada siklus itu belum dicek di lapangan. Lamanya cocok dengan bawang merah dan jauh lebih pendek dari padi.

### Keputusan data

- **NDVI:** aplikasi lomba memakai deret simulasi. Ke-12 petak adalah contoh, jadi NDVI asli di titik itu bukan milik lahan yang dimaksud. `backend/scripts/ingest_ndvi.py` sudah bisa membaca Sentinel-2 asli dan sudah dicoba. Hasilnya baru dipakai agen kalau skripnya dijalankan dengan `--write` untuk petak koperasi sungguhan.
- **Pembeli:** aplikasi lomba memakai 8 pembeli simulasi, jadi `osm_id`-nya kosong. `backend/scripts/fetch_osm_buyers.py` mengambil calon pembeli asli dari OpenStreetMap. Pada 27 Desember 2026 hasilnya 15 tempat di koridor Brebes–Tegal–Slawi: 11 restoran dan 4 pasar. OpenStreetMap tidak memuat kebutuhan, harga, dan kontak. Kolom itu dibiarkan kosong, sehingga agen melewati tempat tersebut dan tidak ada penawaran yang terkirim ke usaha sungguhan tanpa izin mereka.

## Alokasi dan armada

Kode ada di `backend/app/quant/optimizer.py`.

1. Program linear memilih jumlah untuk tiap pembeli supaya pendapatan setelah ongkos kirim paling besar.
2. Jumlahnya dibatasi tiga hal: batas bawah perkiraan hasil panen, permintaan mingguan tiap pembeli, dan muatan satu kendaraan.
3. Muatannya 2.500 kg, yaitu satu truk ringan roda empat (Colt Diesel engkel). Truk jenis ini membawa [2–3 ton](https://auto2000.co.id/berita-dan-tips/truk-engkel). Dengan data contoh, satu kali kirim mengangkut sekitar 20% hasil panen satu petak dan bisa melayani ke-8 pembeli.
4. Sisa panen dijual di pengiriman berikutnya. Aplikasi baru menyusun satu pengiriman untuk satu petak.

## Skema basis data

![Skema basis data](images/skema.png)

- Panah penuh adalah `FOREIGN KEY`. Panah putus-putus adalah hubungan yang dijaga oleh kode, belum oleh database.
- Tabel `plots`, `ndvi_timeseries`, `buyers`, `market_prices`, dan `agent_runs` ada di `db/schema.sql`. Tabel `offer_rounds` dan `offers` ada di `db/offers.sql`.
- Tabel `checkpoints` dibuat oleh `PostgresSaver` saat backend pertama kali dijalankan. Gambar ini tidak memuat semua kolom.

## Batasan yang diketahui

- Deret NDVI ke-12 petak masih simulasi, dibuat dengan bentuk kurva yang sama dengan modelnya. Jadi hasil di aplikasi menunjukkan cara kerjanya, bukan ketepatannya.
- Interval tanggal panen hanya memuat ketidakpastian letak kurva. Umur panen dianggap 60 HST untuk semua petak, padahal di lapangan berkisar 55–65 HST.
- Model sudah diuji balik pada 1.200 siklus tanam pendek di citra Sentinel-2 asli, satu piksel per siklus. Lima hari sebelum panen, perkiraannya rata-rata meleset 4,8 hari, dan interval 95% baru memuat 68% kejadian. Hari panen di uji ini ditaksir dari penurunan NDVI, bukan catatan petani. Karena itu model perlu dikalibrasi dengan catatan tanam dan panen koperasi sebelum dipakai untuk data asli.
- Biaya angkut (Rp150 per kg ditambah Rp15 per kg per km) dan satu truk 2.500 kg per pengiriman masih asumsi. Produktivitas memakai rata-rata Jawa Tengah, bukan catatan petaknya.
- Harga acuan masih data contoh, belum diambil dari PIHPS atau Panel Harga Pangan.
- Tidak ada jalur bagi pengurus untuk tetap mengirim penawaran bila tanggal perkiraan panen sudah lewat. Pengurus perlu mengecek lapangan, lalu membuat run baru setelah data petak diperbarui.
- Peringatan untuk panen 0–2 hari lagi tidak menahan penawaran. Penawaran tetap dikirim walaupun pembeli punya kurang dari 3 hari untuk membalas sebelum tanggal perkiraan panen.
