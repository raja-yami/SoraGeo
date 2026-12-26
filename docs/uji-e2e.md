# Checklist uji menyeluruh

Jalankan setelah deploy, sebelum merekam video, dan sebelum mengumpulkan karya. Bagian otomatis:

```bash
cd backend
python -m pytest                                      # TEST_DATABASE_URL diisi, lihat README
python scripts/smoke_test.py https://<backend>        # keempat baris harus LOLOS
```

Bagian manual, dari jendela penyamaran, sekali di laptop dan sekali di HP:

| No. | Langkah | Yang harus terlihat |
| --- | --- | --- |
| 1 | Buka aplikasi | Peta, 12 petak, 8 pembeli, dan harga acuan tampil tanpa pesan galat |
| 2 | Pilih `BRB-WNS-01`, tekan **Jalankan agen** | Tahap **Penawaran**, tanggal panen beserta rentangnya, daftar pembeli, dan rute di peta |
| 3 | Kosongkan jumlah satu pembeli | Pembeli itu dilewati, jumlah dan ongkos kirim ikut turun |
| 4 | Isi jumlah melebihi hasil panen | Tombol kirim mati dan pesannya menyebut kelebihannya |
| 5 | Kirim penawaran | Tahap **Balasan**, satu tautan untuk tiap pembeli |
| 6 | Buka tautan pertama, terima | Halaman pembeli menampilkan jawabannya. Dashboard masih menunggu pembeli lain |
| 7 | Buka tautan berikutnya, tawar harga lebih rendah dengan catatan | Setelah balasan terakhir, dashboard pindah sendiri ke **Pesanan** dalam beberapa detik |
| 8 | Buka lagi tautan yang sudah dijawab | Jawaban lama tampil dan tidak bisa diubah |
| 9 | Muat ulang dashboard | Tetap di tahap yang sama |
| 10 | Kunci pesanan | Kode `ORD-BRB-…` dan nilai yang sama dengan rincian sebelumnya |
| 11 | Mulai penjualan baru, kirim, jawab satu saja, lalu tekan **Lanjut tanpa menunggu** | Pindah ke **Pesanan**, tautan yang belum dijawab tertutup |
| 12 | Jalankan petak `BRB-BLK-11` | **Penawaran ditahan**, ada nomor tiket dan daftar cek lapangan, tidak ada tautan pembeli |

Sebelum push, pastikan tidak ada rahasia yang ikut:

```bash
git diff origin/main | grep -nE '^\+.*(postgres(ql)?://[^ ]*:[^ ]*@|AIza[0-9A-Za-z_-]{30}|[0-9]{8,10}:[A-Za-z0-9_-]{35})'
```

Hasilnya harus kosong, kecuali alamat database lokal di CI dan `.env.example`.

## Riwayat

| Tanggal | Versi | Hasil |
| --- | --- | --- |
| 25 Des 2026 | Branch `p4-integrasi`, Railway + Supabase | pytest 122 lolos di PostGIS. Smoke test 4 dari 4. Langkah 1–12 dicoba otomatis lewat browser tanpa galat di konsol: 1–3, 5–7, 10, dan 12 di situs online, sisanya dan ukuran HP di server lokal |
| 26 Des 2026 | Branch `p4-integrasi`, dengan Gemini dan Telegram | pytest 124 lolos di PostGIS. Di server online, tiga dari tiga run dipilih Gemini, dan tiga penawaran masuk ke Telegram |
| 26 Des 2026, malam | `main` setelah PR #2, di https://sorageo.vercel.app | pytest 124 lolos di CI. Alur penuh lewat browser tanpa galat di konsol: agen sampai Gate 1 dalam 5,2 detik, tiga balasan pembeli diterima, pesanan terkunci, dan petak `BRB-BLK-11` ditahan. Tujuan tanpa petak: Gemini memanggil alat 14 kali dalam 7,25 detik. Penjualan yang menunggu pembeli tetap tersimpan setelah backend di-deploy ulang. `smoke_test.py` tidak dijalankan ulang |
