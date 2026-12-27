# Deploy

Tiga layanan: Supabase untuk database, Railway untuk backend, Vercel untuk frontend. Kerjakan berurutan karena tiap langkah butuh URL dari langkah sebelumnya.

Alamat resmi: https://sorageo.vercel.app, dibangun otomatis dari branch `main`. Backend: https://api-production-36ba19d6.up.railway.app. Versi uji P4 sebelum masuk `main`: https://sorageo-two.vercel.app. Untuk memperbaruinya, langsung ke bagian [Deploy ulang dari laptop](#deploy-ulang-dari-laptop).

Aplikasi harus hidup tanpa login sampai 19 Januari 2027, dan panitia menganjurkan sampai 30 Januari 2027. Karena itu backend jangan ditaruh di paket gratis yang tidur saat sepi.

| Layanan | Paket | Alasan |
| --- | --- | --- |
| Supabase | Free | Dipakai tim sejak awal, PostGIS sudah aktif. Proyek gratis dijeda kalau seminggu sepi, lihat langkah 1. |
| Railway | Masa coba 30 hari, lalu Hobby, 5 dolar AS per bulan | Tidak tidur. Masa coba akun ini berakhir sekitar 24 Januari 2027 atau saat kredit 5 dolarnya habis, dan setelah itu turun ke paket gratis yang tidur saat sepi. Pantau sisa kreditnya, lalu naik ke Hobby bila perlu. |
| Vercel | Hobby | Cukup untuk frontend ini. |

## 1. Database di Supabase

1. Buka proyek `sorageo-db`, tekan **Connect**, lalu salin connection string **Session pooler** (port 5432). Alamat **Direct** hanya punya IPv6, jadi tidak terjangkau dari banyak jaringan dan layanan hosting.
2. Dari komputer sendiri, siapkan tabelnya:

   ```bash
   cd backend
   pip install -r requirements.txt
   DATABASE_URL="<session pooler>" python scripts/init_db.py --seed
   ```

   PowerShell: `$env:DATABASE_URL="<session pooler>"; python scripts/init_db.py --seed`

   Skrip ini menjalankan `db/schema.sql`, `db/offers.sql`, `db/seed.sql`, dan tabel checkpoint LangGraph. Aman diulang.

Supabase menjeda proyek gratis yang seminggu sepi. `.github/workflows/uptime.yml` membaca database tiga kali sehari untuk mencegahnya. Kalau tetap terjeda, buka proyeknya di dashboard Supabase lalu tekan **Restore**.

### Memperbarui data yang sudah terlanjur diisi

Seed versi pertama menandai deret NDVI dari rumus sebagai `sentinel-2` dan harga contoh sebagai PIHPS. Jalankan ini sekali di SQL Editor **setelah backend versi terbaru dipakai semua orang**, lalu ulangi `init_db.py --seed` untuk membetulkan posisi petak:

```sql
UPDATE ndvi_timeseries SET source = 'simulasi' WHERE source = 'sentinel-2' AND obs_date <= '2026-12-20';
UPDATE market_prices SET source = 'data contoh' WHERE source LIKE 'PIHPS%';
```

Backend lama hanya membaca `sentinel-2`, jadi perkiraan panennya gagal kalau perintah pertama dijalankan lebih dulu.

Sejak model panen memakai kurva naik lalu turun, deret simulasi lama memberi tanggal yang salah. Setelah backend versi itu aktif, langsung jalankan `python scripts/init_db.py --seed`. Baris simulasi lama dihapus dan diganti, baris `sentinel-2` dan data penjualan tidak disentuh.

## 2. Backend di Railway

1. **New Project**, **Deploy from GitHub repo**, pilih repo ini.
2. **Settings**, **Root Directory** diisi `backend`. Railway memakai `backend/Dockerfile`.
3. **Settings**, **Healthcheck Path** diisi `/health`. Endpoint ini membalas 503 kalau database tidak terjangkau, jadi versi yang rusak tidak menggantikan yang sedang jalan. Pilih satu region saja, Singapura, karena masa coba menolak dua region. Isi langsung di Settings, jangan lewat `railway.json`, sebab Railway berhenti membacanya mulai 1 Januari 2027.
4. **Variables**: `APP_ENV=production`, `DATABASE_URL` (session pooler), `GEMINI_API_KEY`, `FRONTEND_ORIGIN=http://localhost:3000` untuk sementara.
5. **Networking**, **Generate Domain**, lalu buka `<URL>/health`. Hasilnya harus `"database": "ok"` dan `"agent": "ok"`.

## 3. Frontend di Vercel

1. **Add New Project**, pilih repo, **Root Directory** diisi `frontend`.
2. Alamat backend dibaca dari `frontend/.env.production`. Kalau URL Railway berubah, ganti di berkas itu, tanpa garis miring di akhir. Environment variable `NEXT_PUBLIC_API_BASE_URL` di Vercel mengalahkan berkas itu, jadi hapus atau samakan nilainya.
3. Deploy, lalu salin URL produksinya.
4. Kembali ke Railway, ganti `FRONTEND_ORIGIN` dengan URL Vercel. Kalau lebih dari satu, pisahkan dengan koma. Yang pertama dipakai di tautan Telegram. Tanpa ini browser memblokir permintaan (CORS) dan tautan pembeli mengarah ke localhost.

Nilai `NEXT_PUBLIC_` ditanam saat build. Kalau diubah, deploy ulang.

## Deploy ulang dari laptop

Tidak perlu push ke GitHub. Pasang CLI-nya sekali, lalu login dengan akun pemilik proyek:

```bash
npm install -g @railway/cli vercel
railway login
vercel login
```

Dari folder repo, selama **Root Directory** di Settings Railway dan Vercel dibiarkan kosong:

```bash
cd backend
railway link                       # proyek sorageo, service api
railway up --service api

cd ../frontend
vercel link                        # proyek sorageo
vercel deploy --prod
```

`vercel link` membuat folder `.vercel` dan berkas `.env.local`. Keduanya jangan di-commit.

## 4. Telegram (opsional)

1. Kirim `/newbot` ke @BotFather, simpan tokennya.
2. Buat grup tim, masukkan bot, lalu kirim `/start` di grup itu. Bot tidak bisa memulai percakapan sendiri.
3. Buka `https://api.telegram.org/bot<TOKEN>/getUpdates` dan ambil `chat.id`. Id grup diawali tanda minus.
4. Isi `TELEGRAM_BOT_TOKEN` dan `TELEGRAM_DEMO_CHAT_ID` di Railway.

Semua penawaran dikirim ke chat demo ini, bukan ke pembeli sungguhan. SMTP tidak dipakai karena Railway memblokirnya di bawah paket Pro.

## 5. Cek

```bash
cd backend
python scripts/smoke_test.py https://<backend>
```

Keempat baris harus `LOLOS`. Lalu ulangi kedua skenario di README lewat HP dengan jendela penyamaran. Jalankan lagi sebelum merekam video, sebelum mengumpulkan, dan beberapa hari sekali sampai 19 Januari.

## Setelah 6 Januari 2027 pukul 23.59 WIB

Kode dibekukan. Yang masih boleh: restart, deploy ulang commit yang sama, memperpanjang hosting, dan mengisi ulang kuota atau API key.

1. Beri tag pada commit yang dikumpulkan: `git tag submission && git push origin submission`.
2. Matikan deploy otomatis di Railway dan Vercel supaya push tidak mengganti versi yang dinilai.
3. Kalau perlu deploy ulang, pakai commit bertag itu.

## Sumber

- https://docs.railway.com/pricing/plans
- https://docs.railway.com/pricing/free-plan
- https://docs.railway.com/infrastructure-as-code#migrating-from-config-as-code
- https://docs.railway.com/networking/outbound-networking
- https://render.com/docs/free
- https://supabase.com/docs/guides/platform/free-project-pausing
- https://supabase.com/docs/guides/database/connecting-to-postgres
