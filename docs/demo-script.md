# Skenario Video Demo

> **Status:** Alurnya sudah dicoba di https://sorageo.vercel.app pada 26 Desember 2026. Angkanya mengikuti data contoh di `db/seed.sql`. Durasi tiap bagian masih rencana, ukur lagi saat latihan.

## Aturan dari guidebook

- Durasi 90 detik sampai 3 menit. Di luar itu nilai dikurangi 5 poin, dan lewat 3 menit tidak dinilai. Target kita 2 menit 45 detik.
- Resolusi minimal 720p. Rekam di 1080p.
- Satu kali rekam tanpa potongan. Kalau ada yang salah, ulang dari awal.
- Urutannya: alur pengguna, agen yang bekerja (pemanggilan alat terlihat), lalu persetujuan manusia sebelum penawaran dan pesanan.
- Versi yang direkam harus sama dengan yang online dan yang ada di `main`. Rekam setelah kode dibekukan.
- Unggah ke YouTube (Unlisted) atau Google Drive (siapa saja yang punya tautan). Tautannya harus aktif sampai 19 Januari 2027.

## Sebelum merekam

1. Buka https://sorageo.vercel.app di jendela penyamaran, tekan **Penjualan baru** kalau ada penjualan lama yang terbuka.
2. Jalankan alurnya sekali sampai selesai, supaya server sudah aktif dan Gemini terbukti menjawab.
3. Buka Telegram di samping browser kalau pesan penawaran mau ikut direkam. Tutup chat lain dan matikan notifikasi.
4. Bagian agen: pilih **Biar agen yang memilih**, jangan pilih petak. Dengan cara ini Gemini membandingkan beberapa petak dan memanggil alat 14 kali saat diuji. Kalau petaknya sudah dipilih, hanya 1 kali.

## Urutan rekaman

| Waktu | Di layar | Yang disampaikan |
| --- | --- | --- |
| 0:00–0:15 | Peta 12 petak dan titik pembeli | Harga bawang merah jatuh saat panen bersamaan. Sora mencari pembeli sebelum panen |
| 0:15–0:35 | Petak **Biar agen yang memilih**, tujuan dibiarkan, tekan **Jalankan agen** | Pengurus menulis tujuan. Agen yang menentukan petaknya |
| 0:35–1:00 | Buka **Log agen**, gulir pelan sampai habis | Gemini memanggil data petak, perkiraan panen, harga, dan pembeli. Angkanya dihitung oleh kode |
| 1:00–1:25 | Tahap **Penawaran**: tanggal panen dan rentangnya, rute, ubah satu jumlah, lalu kirim | Persetujuan pertama. Belum ada pembeli yang dihubungi sebelum tombol ini ditekan |
| 1:25–2:00 | **Buka halaman pembeli** satu per satu: terima, tawar harga, terima | Pembeli membalas dari tautannya sendiri tanpa akun |
| 2:00–2:20 | Tahap **Pesanan**: periksa balasan, tekan **Kunci pesanan**, kode `ORD-BRB-…` muncul | Persetujuan kedua. Pesanan baru sah setelah dikunci pengurus |
| 2:20–2:45 | **Penjualan baru**, petak `BRB-BLK-11`, **Jalankan agen** | Data berawan membuat rentangnya ±8,7 hari, batasnya ±3 hari. Penawaran ditahan dan tiket cek lapangan dibuat |

Pilihan petak oleh Gemini bisa berbeda antar rekaman, jadi jangan menyebut kode petak di narasi sebelum hasilnya muncul. Kalau Gemini sedang galat, petak dipilih oleh aturan biasa dan log menuliskannya. Ulangi rekaman kalau itu terjadi.

Sebutkan di narasi atau teks layar bahwa NDVI, permintaan pembeli, dan harga masih data contoh.

## Angka acuan untuk video, poster, dan proposal

Angka ini dibaca dari aplikasi pada 26 Desember 2026. **Masih sementara**, karena akan berubah setelah model panen dan kapasitas armada direvisi. Perbarui tabel ini setelah P2 mengunci angkanya, lalu samakan ketiga materi dengan tabel ini.

| Yang disebut | Skenario 1, `BRB-WNS-01` | Skenario 2, `BRB-BLK-11` |
| --- | --- | --- |
| Rentang tanggal panen (95%) | 19 Januari 2027, ±1,6 hari | ±8,7 hari, batasnya ±3 hari |
| Perkiraan hasil | 12.790 kg (10.570–15.000 kg) | Tidak ditawarkan |
| Penawaran | 1.000 kg ke 3 dari 8 pembeli | 0 |
| Nilai penawaran | Rp34.084.000 | 0 |
| Ongkos kirim | Rp362.655 | 0 |

Data yang dipakai: 12 petak, 8 pembeli, 16 pengamatan NDVI simulasi per petak.

## Kalau macet di "Menunggu balasan pembeli"

Setelah pembeli terakhir membalas, agen lanjut ke tahap **Pesanan** sendiri, biasanya dalam 10 detik. Kalau server atau database terputus tepat saat itu, server mencoba lagi sampai sekitar 16 detik lalu berhenti. Balasan pembeli tidak hilang. Lanjutkan seperti ini:

1. Tunggu 20 detik, lalu muat ulang halaman. Kalau dashboard tertutup, buka `https://sorageo.vercel.app/?run=<run_id>`.
2. Tekan **Lanjut tanpa menunggu**, lalu baca kalimat yang muncul:
   - "Semua pembeli sudah membalas, tetapi agen belum lanjut." Tekan **Tutup dan lanjut**. Semua balasan tetap ikut.
   - "Penawaran untuk … pembeli yang belum membalas akan ditutup…" Artinya masih ada yang belum menjawab. Kalau tetap dilanjutkan, tautan mereka tertutup permanen.
3. Kalau muncul "Agen masih mengirim penawaran", tunggu 5 detik lalu tekan lagi. Tombol ini aman ditekan berulang kali.
4. Kalau dashboard tidak bisa dibuka, kirim perintah yang sama lewat terminal:

   ```bash
   curl -X POST https://api-production-36ba19d6.up.railway.app/api/agent/runs/<run_id>/continue
   ```

5. Kalau masih gagal, buka `/health` di alamat backend. Bila `database` atau `agent` bukan `ok`, minta pemegang akun Railway menekan **Restart**, lalu ulangi langkah 2. Data penjualan tersimpan di database, jadi tidak hilang saat restart.

Tombol ini hanya memindahkan penjualan ke tahap **Pesanan**. Pesanannya tetap harus dikunci pengurus. Kalau ini terjadi saat merekam video, ulangi rekamannya dari awal.
