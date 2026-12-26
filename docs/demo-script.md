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
| 2:20–2:45 | **Penjualan baru**, petak `BRB-BLK-11`, **Jalankan agen** | Citra berawan membuat rentangnya ±8,7 hari, batasnya ±3 hari. Penawaran ditahan dan tiket cek lapangan dibuat |

Pilihan petak oleh Gemini bisa berbeda antar rekaman, jadi jangan menyebut kode petak di narasi sebelum hasilnya muncul. Kalau Gemini sedang galat, petak dipilih oleh aturan biasa dan log menuliskannya. Ulangi rekaman kalau itu terjadi.

Sebutkan di narasi atau teks layar bahwa NDVI, permintaan pembeli, dan harga masih data contoh.
