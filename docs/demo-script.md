# Skenario Video Demo

> **Status:** Alurnya sudah dicoba di https://sorageo.vercel.app, terakhir pada 31 Desember 2026 setelah PR #15 dipasang. Angkanya mengikuti data contoh di `db/seed.sql`. Durasi tiap bagian masih rencana, ukur lagi saat latihan.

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
4. Bagian agen: pilih **Biar agen yang memilih**, jangan pilih petak. Dengan cara ini Gemini mengecek ke-12 petak dan biasanya memanggil alat 14 atau 15 kali. Sesekali hanya 3–6 kali. Kalau itu terjadi, ulangi rekaman supaya perbandingannya terlihat. Kalau petaknya sudah dipilih, hanya 1 kali.
5. Setelah **Jalankan agen** ditekan, tunggu 5–18 detik. Isi jeda ini dengan narasi. Kalau lebih dari 25 detik, layanan Gemini sedang penuh. Coba lagi beberapa menit kemudian.

## Urutan rekaman

| Waktu | Di layar | Yang disampaikan |
| --- | --- | --- |
| 0:00–0:15 | Peta 12 petak dan titik pembeli | Harga bawang merah jatuh saat panen bersamaan. Sora mencari pembeli sebelum panen |
| 0:15–0:35 | Petak **Biar agen yang memilih**, tujuan dibiarkan, tekan **Jalankan agen** | Pengurus menulis tujuan. Agen yang menentukan petaknya |
| 0:35–1:00 | Buka **Log agen**, gulir pelan sampai habis | Gemini mengecek perkiraan panen tiap petak, lalu memilih satu. Harga, pembeli, dan rute dihitung oleh kode |
| 1:00–1:25 | Tahap **Penawaran**: tanggal panen dan rentangnya, grafik NDVI, rute, tekan **Ubah** pada satu pembeli, lalu kirim | Persetujuan pertama. Belum ada pembeli yang dihubungi sebelum tombol ini ditekan |
| 1:25–2:00 | **Buka halaman pembeli** untuk dua pembeli: satu terima, satu tawar harga. Lalu **Lanjut tanpa menunggu** dan **Tutup dan lanjut** | Pembeli membalas dari tautannya sendiri tanpa akun. Penawaran yang tidak dijawab ditutup |
| 2:00–2:20 | Tahap **Pesanan**: periksa balasan, tekan **Kunci pesanan**, kode `ORD-BRB-…` muncul | Persetujuan kedua. Pesanan baru sah setelah dikunci pengurus |
| 2:20–2:45 | **Penjualan baru**, petak `BRB-BLK-11`, **Jalankan agen** | Data berawan membuat rentangnya ±6,3 hari, batasnya ±3 hari. Penawaran ditahan dan tiket cek lapangan dibuat |

Pilihan petak oleh Gemini bisa berbeda antar rekaman, jadi jangan menyebut kode petak di narasi sebelum hasilnya muncul. Kalau Gemini sedang galat, petak dipilih oleh aturan biasa dan log menuliskannya. Ulangi rekaman kalau itu terjadi.

Sebutkan di narasi atau teks layar bahwa NDVI, permintaan pembeli, dan harga masih data contoh.

## Angka acuan untuk video, poster, dan proposal

Dibaca dari aplikasi online pada 27 Desember 2026, setelah model panen, armada, dan data contoh diperbarui. Samakan ketiga materi dengan tabel ini. Angkanya hanya berubah kalau `db/seed.sql`, model, atau asumsi biaya diubah.

| Yang disebut | `BRB-WNS-01` | `BRB-WNS-02` | `BRB-BLK-11` |
| --- | --- | --- | --- |
| Tanggal panen dan rentang 95% | 11 Januari 2027, ±1,5 hari | 3 Januari 2027, ±1 hari | 10 Januari 2027, ±6,3 hari. Batasnya ±3 hari |
| Perkiraan hasil | 12.790 kg (10.320–15.260 kg) | 12.070 kg (9.740–14.400 kg) | Tidak ditawarkan |
| Penawaran | 2.500 kg ke 8 pembeli | 2.500 kg ke 8 pembeli | 0 |
| Nilai penawaran | Rp83.559.000 | Rp83.559.000 | 0 |
| Ongkos kirim | Rp1.055.520 | Rp996.495 | 0 |
| Rute | 60,2 km, 56 menit | 60,9 km, 57 menit | Tidak ada |

Pakai `BRB-WNS-01` untuk poster dan proposal. Kalau agen yang memilih, hasilnya bergantung pada hari perekaman, karena agen mencari panen terdekat yang masih minimal 3 hari lagi. Petak yang seharusnya dipilih:

| Hari merekam | Petak | Panen |
| --- | --- | --- |
| 31 Desember | `BRB-WNS-02` | 3 Januari 2027 |
| 1–2 Januari | `BRB-WNS-07` | 5 Januari 2027 |
| 3–6 Januari | `BRB-WNS-01` | 11 Januari 2027 |

Jangan memilih petak yang panennya sudah lewat, misalnya `BRB-WNS-05` (30 Desember), kecuali memang ingin memperlihatkan penahanannya.

Selama penjurian, tanggal panen petak contoh satu per satu akan lewat. Petak yang dipilih langsung sesudah tanggal perkiraan panennya lewat akan ditahan dengan tiket cek lapangan, karena belum diketahui apakah bawangnya sudah dipanen atau masih di lahan. Untuk `BRB-WNS-01`, ini berlaku sesudah 11 Januari 2027. Draf yang dibuat lebih awal juga ditahan bila Gate 1 baru disetujui sesudah tanggal itu. Pada 9–11 Januari, penawaran petak itu masih bisa dikirim, tetapi log memberi peringatan karena pembeli punya kurang dari 3 hari untuk membalas. Lima petak lain panen 17–24 Januari, jadi pilihan otomatis tetap punya petak yang panennya minimal 3 hari lagi sampai 19 Januari. Hal ini dijaga tes. Untuk demo langsung di final 17 Januari, pakai **Biar agen yang memilih**. Hasilnya seharusnya `BRB-WNS-06`, panen 21 Januari.

Rute dihitung server OSRM publik, jadi jarak dan ongkosnya bisa bergeser sedikit kalau data jalannya diperbarui.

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
