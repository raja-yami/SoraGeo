# Design Document: p1-day2-sale-window-review

## Overview

Spec ini menutup celah yang ditemukan di audit 28 Desember 2026: di `main` `7a34449`, petak yang tanggal perkiraan panennya sudah lewat tetap sampai ke `dispatch_offers`. Perbaikannya dibagi dua paket yang bisa dipasang dan dibatalkan sendiri-sendiri.

- **Paket A, validasi tanggal panen (wajib setelah K1 disetujui).** Paket ini menambah satu fungsi murni dan dua titik pemeriksaan di `graph.py`. Validasi_Pertama berjalan setelah forecast dihitung dan sebelum alokasi pembeli. Validasi_Kedua berjalan setelah Gate 1 disetujui dan sebelum `dispatch_offers`. Penahanan memakai status `rejected_uncertainty` dan bentuk `uncertainty_alert` yang sudah ada, jadi API, frontend, dan file P4 tidak berubah.
- **Paket B, anggaran waktu planner global (opsional).** Paket ini memberi satu tenggat untuk semua model Gemini, tool call, dan retry. Paket B hanya menyentuh `planner.py` dan tidak bergantung pada Paket A.

### Keputusan desain

| Kode | Keputusan | Alasan |
| --- | --- | --- |
| D1 | Pemeriksaan ada di graf, bukan di route API | Kasus A dan B terjadi di tingkat graf. Graf adalah satu-satunya jalan ke `dispatch_offers`, jadi pemeriksaan di sana juga berlaku untuk pemanggil selain route. Jamnya pun satu sumber, yaitu Jam_Agen. |
| D2 | Validasi_Kedua dijalankan di dalam node `approval_gate_1`, setelah `interrupt()` mengembalikan keputusan | Saat di-resume, LangGraph menjalankan ulang node dari awal, jadi kode sesudah `interrupt()` selalu memakai jam saat persetujuan diproses, termasuk sesudah server restart. Node baru di antara Gate 1 dan dispatch akan membuka celah: checkpoint bisa berhenti di antara keduanya. |
| D3 | Ambang `hold` adalah titik estimasi sudah lewat (`d < 0`). Untuk `0 ≤ d < 3` hanya diberi peringatan | Peringatan di frontend (`HarvestWindow.tsx`) dan urutan `_nearest_harvest` memakai titik estimasi yang sama. Aturan 3 hari tidak dijadikan hard constraint karena menjual tepat menjelang atau saat panen masih masuk akal. Aturan itu hanya memastikan pembeli punya waktu membalas. |
| D4 | Penahanan memakai `rejected_uncertainty`, `action_required` `field_verification`, dan tiket `VER-…` | Dashboard sudah menampilkan status ini dengan judul "Penawaran ditahan, cek petak dulu", alasan, checklist, tiket, dan catatan kuning tanggal lewat. Status baru akan membuat halaman kosong, karena `RunStage` tidak punya cabang untuknya. |
| D5 | Gate 2 tidak diperiksa | Gate 2 memutuskan balasan pembeli yang nyata. Tanggal penawaran sudah diperiksa saat dikirim. |
| D6 | Fungsi murni ditaruh di `app/quant/sale_window.py`, ditulis ulang dari nol | Steering menaruh perhitungan di `app/quant/`. Kode Sesi 2 hanya menjadi referensi, karena aturannya berbeda (lead 0, data kedaluwarsa 15 hari). |
| D7 | Tes property memakai pytest dengan enumerasi lengkap dan `random.Random(seed)`, tanpa Hypothesis | `main` tidak punya Hypothesis. Domain tanggal kecil dan diskret, jadi enumerasi lengkap lebih kuat daripada sampel acak, dan tidak ada dependensi baru menjelang code freeze. Hypothesis tetap bisa ditambah bila P4 setuju (K8). |

## Root cause

1. **Keandalan dan kelayakan waktu dianggap sama.** `_after_prediction` hanya membaca `forecast["is_reliable"]`, yang mengukur lebar interval. Tidak ada node yang membandingkan `harvest_date` dengan hari ini.
2. **Aturan tanggal hanya ada di pemilihan otomatis.** `_nearest_harvest` menaruh petak lewat panen di urutan terakhir, tetapi petak yang dipilih operator lewat `plot_codes` atau teks tujuan tidak melewati aturan itu.
3. **Draf tidak diperiksa ulang.** `forecast` disimpan di checkpoint saat draf dibuat. `approval_gate_1` hanya menerapkan edit, dan `_after_gate_1` mengirim semua status selain `cancelled` ke `dispatch_offers`.
4. **Lapisan lain juga tidak memeriksa.** `routes_agent.approve_gate_1` hanya memeriksa status dan edit. `service.create_offers` menyalin `harvest_date` apa adanya. Satu-satunya pengingat adalah `TimingNote` di frontend, yang dihitung dari jam peramban dan tidak menghalangi tombol kirim.
5. **Tes tidak menangkapnya.** `test_agent_graph.py` memakai jam tetap 25 Desember. `test_agent_api.py` memakai BRB-WNS-01, yang panennya masih jauh, dengan jam sistem.

## Alternatif yang dievaluasi

| Alternatif | API | Frontend | Checkpoint | Pengalaman pengguna | Demo penjurian |
| --- | --- | --- | --- | --- | --- |
| A. Peringatan saja | Tidak berubah | Tidak berubah (`TimingNote` sudah ada) | Hanya teks trace | Admin masih bisa mengirim penawaran bertanggal lampau. Kasus A dan B tetap terjadi | Tidak terdampak |
| B. Penahanan dan tiket verifikasi (**direkomendasikan untuk `d < 0`**) | Status dan bentuk yang sudah ada. Respons Gate 1 yang ditahan sama bentuknya dengan penolakan (`offers` kosong) | Tidak berubah. `RejectedOutcome` menampilkan alasan, tiket, dan catatan kuning. Bila ditahan sesudah Gate 1, bilah tahap kembali ke "Perkiraan, ditahan" (kosmetik) | Run berakhir di END. Keputusan Gate 1 tetap tersimpan di `gate_1_decision` | Jelas dan bisa dijelaskan ke juri. Tidak ada jalur override, jadi admin harus cek lapangan lalu membuat run baru | Pilihan otomatis tidak terdampak sampai 21 Jan. BRB-WNS-01 yang dipilih langsung ditahan sesudah 11 Jan |
| C. Penolakan terkontrol | Kode galat baru (aditif), misalnya 409 di `approve-gate-1` dan 422 di `POST /runs` | Pesan galat umum sudah tampil lewat `ErrorNote`. Tiket tidak ada | Gate 1 tetap terbuka tanpa batas sampai admin menolak. Route butuh sumber jam kedua | Admin melihat galat dan hanya bisa menekan Batalkan. Tidak ada catatan di trace | Tidak terdampak |
| D. Verifikasi ulang oleh pengurus (override) | Field opsional baru di `Gate1Request`, misalnya `confirm_harvest_available` | Butuh centang baru di `ApprovalGate1.tsx` (P3). Tanpa itu, override tidak bisa dipakai dari dashboard | Konfirmasi tersimpan di `gate_1_decision` | Paling sesuai praktik lapangan | Tidak bisa dipasang sebelum code freeze tanpa P3 |

Rekomendasinya B untuk tanggal yang sudah lewat dan A untuk 0–2 hari lagi. D layak dibahas sesudah penjurian.

## Perilaku per kasus (kebijakan yang direkomendasikan)

`d` = Sisa_Hari_Panen pada saat pemeriksaan, `w` = `harvest_window_days`.

| Kasus | Validasi_Pertama (draf) | Validasi_Kedua (Gate 1 approve) | Hasil |
| --- | --- | --- | --- |
| Panen sudah lewat (`d < 0`) | `hold` | Tidak tercapai | `rejected_uncertainty`, tiket, tanpa alokasi |
| Panen hari ini (`d = 0`) | `warn` | `warn` | Sampai Gate 1 dengan trace `warning`. Penawaran dikirim bila disetujui hari itu |
| Panen 1–2 hari lagi | `warn` | `warn` atau `hold` bila disetujui sesudah tanggal panen | Seperti di atas |
| Panen tepat 3 hari lagi | `proceed` | Bergantung pada tanggal persetujuan | Teks dan angka sama dengan `main` |
| Panen lebih dari 3 hari lagi | `proceed` | Bergantung pada tanggal persetujuan | Sama dengan `main` |
| Rentang melintasi hari ini (`d − w ≤ 0 ≤ d + w`) | `warn` bila `d ≥ 0` (dengan kalimat tambahan), `hold` bila `d < 0` | Sama | Hanya kalimat trace yang bertambah |
| Draf disetujui sesudah tanggal panen lewat (Kasus B) | `warn` (d = 1) | `hold` (d = −6) | `rejected_uncertainty`, trace `dispatch_offers_gate_1` `warning`, 0 penawaran |
| Server restart saat menunggu Gate 1 | Sudah tersimpan | Dijalankan saat resume dengan jam saat itu | Sama dengan tanpa restart |
| Semua petak sudah lewat | Petak terpilih otomatis (`_nearest_harvest`) ditahan | Tidak tercapai | `rejected_uncertainty` |
| Petak tidak andal | Guardrail_Statistik lebih dulu, tanpa melihat `d` | Tidak tercapai | Sama persis dengan `main` |
| Admin menolak Gate 1 | | Tidak dijalankan | `cancelled`, sama dengan `main` |

## Architecture

```mermaid
flowchart TD
    A[plan_goal] --> B[fetch_ndvi_timeseries]
    B --> C["predict_harvest_stats<br/>+ Validasi_Pertama"]
    C -->|forecast null / tidak andal| G[uncertainty_guardrail]
    C -->|andal, hold| G
    C -->|andal, proceed / warn| M[match_buyers_and_route]
    G --> E1([END: rejected_uncertainty])
    M --> H["approval_gate_1<br/>interrupt gate_1"]
    H -->|reject / alokasi kosong| E2([END: cancelled])
    H -->|"approve + Validasi_Kedua hold"| E3([END: rejected_uncertainty])
    H -->|"approve + proceed / warn<br/>status running"| D["dispatch_offers (P4)"]
    D --> W["await_buyer_replies<br/>interrupt wait_for_buyers"]
    W --> J["approval_gate_2<br/>interrupt gate_2"]
    J --> E4([END: completed / cancelled])
```

Jumlah node, nama step `trace_logs`, dan tiga `interrupt()` tidak berubah. Ada dua perubahan edge:
- `_after_prediction` mengirim `hold` ke `uncertainty_guardrail`.
- `_after_gate_1` hanya mengirim status `running` ke `dispatch_offers`. Status lain berakhir di END.

## Components and Interfaces

### `backend/app/quant/sale_window.py` (baru, sekitar 50 baris)

```python
SaleAction = Literal["proceed", "warn", "hold"]

@dataclass(frozen=True)
class SaleTiming:
    today: date
    harvest_date: date
    days_to_harvest: int          # d
    window_days: float            # w
    lead_days: int
    action: SaleAction
    window_includes_today: bool

    def to_state(self, checked_at: Literal["draft", "gate_1"]) -> dict[str, Any]: ...

def wib_date(moment: datetime) -> date:
    """Tanggal WIB dari waktu berzona. ValueError untuk waktu tanpa zona."""

def assess_sale_timing(harvest_date: date, window_days: float, today: date, lead_days: int) -> SaleTiming:
    """d < 0 -> hold, 0 <= d < lead -> warn, d >= lead -> proceed.
    ValueError bila window_days negatif atau bukan bilangan hingga, atau lead_days < 1."""
```

Modul ini hanya mengimpor `app.clock.WIB`. Ia tidak membaca jam, database, atau jaringan, dan tidak mengimpor dari `app.agent`. Nilai lead diberikan oleh pemanggil.

### `backend/app/agent/graph.py`

1. **Jam yang bisa diganti di tes.**
   - `build_agent_graph(..., clock: Callable[[], datetime] | None = None)` memakai `clock or _wib_now`.
   - `_wib_now()` memanggil `now_wib()` lewat nama global modul `graph`, sehingga `monkeypatch.setattr("app.agent.graph.now_wib", ...)` berlaku. Di produksi perilakunya sama.
   - `create_agent_graph` tidak berubah.
2. **`AgentNodes._today()`** mengembalikan `wib_date(self._clock())`.
3. **`predict_harvest_stats`.** Untuk forecast andal, node menghitung `timing = assess_sale_timing(result.harvest_date, result.harvest_window_days, self._today(), MIN_LEAD_DAYS)` lalu mengembalikan `sale_window = timing.to_state("draft")`.
   - `proceed`: status `ok`, teks sama persis dengan `main`.
   - `warn`: status `warning`. Teks `main` ditambah kalimat peringatan.
   - `hold`: status `warning`. Teks `main` ditambah kalimat penahanan.
   - Forecast null atau tidak andal: tidak berubah.
4. **`_after_prediction`.** Bila forecast tidak ada, tidak andal, atau `(state.get("sale_window") or {}).get("action") == "hold"`, router mengarah ke `uncertainty_guardrail`. Selain itu ke `match_buyers_and_route`.
5. **`uncertainty_guardrail`.** Cabang baru di awal node: bila forecast andal dan `sale_window.action == "hold"`, node mengembalikan `_timing_hold(state, stage="draft")`. Selain itu kodenya tidak berubah.
6. **`approval_gate_1`.** Sesudah `interrupt()`:
   1. Keputusan selain `approve` menghasilkan `cancelled`, seperti di `main`.
   2. Lalu node menghitung `timing` dari `state["forecast"]` dan `self._today()`. Bila forecast atau `harvest_date` tidak ada, atau `timing.action == "hold"`, node mengembalikan `_timing_hold(state, stage="gate_1", decision=decision)`.
   3. Sesudah itu edit diterapkan seperti di `main`.
7. **`_after_gate_1`.** `"dispatch_offers" if state["status"] == "running" else END`.
8. **`_timing_hold(state, stage, decision=None)`** mengembalikan:

```python
{
    "status": "rejected_uncertainty",
    "allocations": [],
    "route_geojson": None,
    "uncertainty_alert": {"reason": ..., "action_required": "field_verification",
                          "ticket_code": f"VER-{today:%Y%m%d}-{int(code[-2:]):03d}", "checklist": [...]},
    "sale_window": timing.to_state(stage) if timing else None,
    # Hanya untuk stage "gate_1":
    "gate_1_decision": decision,
    "trace_logs": self._log(state, "dispatch_offers_gate_1", "warning", ...),
}
```

### `backend/app/agent/state.py`

Satu kunci internal baru di bagian "Internal graf": `sale_window: dict[str, Any] | None`. `run_response` tidak mengirimnya, karena hanya membaca kunci kontrak.

### Yang tidak berubah

`routes_agent.py`, `run_store.py`, `planner.py` (untuk Paket A), `tools.py`, `buyer_flow.py`, `app/offers/`, `routes_offers.py`, `routes_webhook.py`, `ndvi_forecast.py`, `optimizer.py`, `db/`, dan `frontend/`.

Respons `approve-gate-1` saat ditahan sudah benar tanpa perubahan route. Route hanya mengisi `offers` untuk status `waiting_buyer` atau `waiting_gate_2`, jadi responsnya `offers_dispatched` 0, `offers` kosong, `buyer_portal_url` null, dan `dispatched_at` null.

## Data Models

### Kunci state `sale_window` (internal)

```json
{
  "checked_at": "gate_1",
  "today": "2027-01-17",
  "harvest_date": "2027-01-11",
  "days_to_harvest": -6,
  "window_days": 1.5,
  "lead_days": 3,
  "action": "hold",
  "window_includes_today": false
}
```

### Template teks (semua dari kode, tidak dari LLM)

`{h}` dan `{today}` diformat dengan `_date` ("11 Januari 2027"). `{n}` = `-d`.

| Tempat | Kondisi | Teks |
| --- | --- | --- |
| Trace `predict_harvest_stats`, ditambahkan ke teks `main` | `warn`, `d = 0` | `Perkiraan panen jatuh hari ini, kurang dari {lead} hari waktu balas pembeli.` |
| | `warn`, `d > 0` | `Panen {d} hari lagi, kurang dari {lead} hari waktu balas pembeli.` |
| | `warn` dan rentang mencakup hari ini | ditambah `Rentang perkiraan sudah mencakup hari ini.` |
| | `hold` | `Perkiraan panen sudah lewat {n} hari dari hari ini ({today}). Penawaran ditahan.` |
| `uncertainty_alert.reason` | `hold` di draf | `Perkiraan panen petak {code} jatuh pada {h}, sudah lewat {n} hari dari hari ini ({today}). Belum diketahui apakah bawangnya sudah dipanen, masih di lahan, atau sudah terjual, jadi penawaran ditahan sampai dicek.` |
| | `hold` di Gate 1 | `Gate 1 disetujui pada {today}, tetapi perkiraan panen petak {code} ({h}) sudah lewat {n} hari. Belum diketahui apakah bawangnya sudah dipanen, masih di lahan, atau sudah terjual, jadi penawaran tidak dikirim.` |
| | forecast hilang di Gate 1 | `Draf petak {code} tidak memuat tanggal perkiraan panen, jadi penawaran tidak dikirim.` |
| `uncertainty_alert.checklist` | semua `hold` | `Pastikan bawang di Petak {code} masih di lahan dan belum terjual`; `Bila masih di lahan, cek fisik leher batang (rebah >60%) dan ukur sampel berat umbi pada 3 titik acak`; `Catat tanggal panen sebenarnya untuk memperbaiki data petak` |
| Trace `dispatch_offers_gate_1` (`warning`) | `hold` di Gate 1 | `Gate 1 disetujui, tetapi perkiraan panen sudah lewat {n} hari. Penawaran tidak dikirim. Tiket {ticket}.` |

Kalimat alasan di draf memakai `today` dari `sale_window` yang disimpan, bukan jam baru. Dengan begitu tanggal di trace, alasan, dan tiket sama walaupun langkahnya melewati tengah malam.

## Error Handling

| Kondisi | Penanganan | Arah aman |
| --- | --- | --- |
| `harvest_window_days` negatif atau NaN, lead < 1 | `ValueError` dari `assess_sale_timing` | Node gagal, graf berhenti sebelum alokasi atau dispatch. `RunSyncedGraph` tetap menyinkronkan langkah terakhir. |
| Jam tanpa zona | `ValueError` dari `wib_date` | Sama. `now_wib` selalu berzona, jadi kondisi ini hanya bisa muncul dari jam tes yang salah. |
| `forecast` atau `harvest_date` hilang saat Gate 1 disetujui | Penahanan dengan alasan "Draf … tidak memuat tanggal perkiraan panen" | Tidak ada dispatch |
| Checkpoint lama tanpa `sale_window` | Validasi_Kedua tetap berjalan karena hanya membaca `forecast` | Tidak ada dispatch untuk tanggal lewat |
| Server mati di antara `approval_gate_1` dan `dispatch_offers` | Tidak ada jalur yang melanjutkannya otomatis. `_resume_if_waiting` hanya melanjutkan `wait_for_buyers`, dan route Gate 1 menolak status `running`. | Risiko sisa, dicatat di bagian risiko |

## Paket B: anggaran waktu planner global

### Kondisi `main` (dibaca dari kode dan google-genai 3.12.0 terpasang)

| Hal | Nilai | Sumber |
| --- | --- | --- |
| Model | `gemini-3.5-flash-lite`, lalu `gemini-3.1-flash-lite` | `config.gemini_model` |
| Timeout HTTP | 15 detik per permintaan, dipasang di klien | `create_planner`, `HttpOptions(timeout=15000)` |
| Arti timeout di httpx | Satu angka berlaku per fase (connect, write, read, pool), bukan total | Jalur sinkron SDK meneruskan `timeout=` ke `httpx.Client.request` |
| Retry bawaan SDK | Tidak ada. `retry_options` kosong menjadi `stop_after_attempt(1)` | `google.genai._api_client.retry_args` |
| Retry Sora | Hanya untuk 503: dua kali, jeda 0,5 dan 1,5 detik | `BUSY_RETRY_DELAYS` |
| Anggaran per model | 45 detik, hanya diperiksa di awal setiap giliran | `GeminiPlanner.plan` |
| Batas giliran dan tool | 6 giliran, 20 tool call | `GeminiPlanner` |
| Tool yang memanggil OSRM | `compute_delivery_route`, timeout 5 detik | `OsrmClient` |
| Anggaran total semua model | Tidak ada | `Planner.plan` |

### Batas waktu teoretis (dari kode, belum diukur)

- **Model yang tidak menjawab:** panggilan pertama timeout sekitar 15 detik, lalu `ReadTimeout` membuat planner pindah ke model berikutnya. Dua model sekitar 30 detik, lalu planner deterministik.
- **Model yang menjawab lambat tetapi berhasil di setiap giliran,** misalnya 14 detik per giliran: giliran ke-4 mulai di detik 42, masih di bawah 45, dan selesai sekitar detik 56. Waktu tool di giliran terakhir ditambahkan ke angka itu.
- **Kasus terburuk yang dibuat-buat:** giliran dimulai di detik 44,9, lalu 503, 503, dan jawaban lambat. Hasilnya 45 + 0,5 + 1,5 + 3 × 15 ≈ 92 detik per model, atau sekitar 184 detik untuk dua model, belum termasuk waktu tool.

Hasil ukur yang ada berasal dari catatan P4 di `docs/uji-e2e.md`, bukan dari sesi ini:
- Kunci Gemini salah: seluruh run 8 detik.
- Gemini dan OSRM tidak terjangkau: 47 detik.
- Produksi normal: agen 9–14 detik.
- 14 tool call: 7,25 detik.

Angka 3 menit adalah batas teoretis kasus terburuk, bukan hasil pengukuran.

### Perbandingan dengan branch Sesi 2

Branch `feat/p1-day1-planner-validation` memakai anggaran total 30 detik dengan timeout per panggilan `min(call_timeout, sisa)` lewat `GenerateContentConfig(http_options=...)`. Strukturnya tidak bisa dipakai langsung, karena `main` sekarang punya model cadangan, retry 503, dan `_nearer_plot_note` yang meminta `submit_plan` kedua. Rancangan di bawah ditulis ulang untuk struktur `main`.

### Rancangan

- Konstanta di `planner.py`: `PLANNER_TIME_BUDGET_SECONDS = 30.0` (K7), `MIN_CALL_SECONDS = 1.0`, dan `PlannerTimeout(PlannerError)`.
- `Planner(..., time_budget_seconds: float | None = None, monotonic=time.monotonic)`. Nilai `None` mempertahankan perilaku sekarang, sehingga 75 tes planner lama tidak berubah.
- `Planner.plan` menghitung `deadline` satu kali, lalu memberikannya ke setiap `GeminiPlanner.plan(..., deadline=deadline)`. Sebelum mencoba model berikutnya, planner memeriksa sisa waktu. Bila kurang dari `MIN_CALL_SECONDS`, planner langsung beralih ke planner deterministik dengan alasan `anggaran waktu planner {budget:g} detik habis`.
- Di `GeminiPlanner`:
  - Sisa waktu diperiksa sebelum setiap giliran, setiap retry, dan setiap tool call.
  - Setiap panggilan memakai salinan config dengan `http_options=HttpOptions(timeout=int(min(call_timeout, sisa) * 1000))`.
  - Jeda retry dilewati bila jeda ditambah `MIN_CALL_SECONDS` melewati tenggat.
  - `time.sleep` dan `time.monotonic` bisa disuntik.
- `create_planner(..., time_budget_seconds=PLANNER_TIME_BUDGET_SECONDS)` meneruskan anggaran dan `timeout_seconds` ke setiap `GeminiPlanner`. `config.py` tidak diubah.
- Batas atas dengan Paket B adalah 30 detik ditambah satu tool call (OSRM paling lama 5 detik). Ada satu catatan: timeout httpx berlaku per fase.

### Penilaian

- **Aman secara teknis** bila tes dengan jam palsu lulus dan timeout per panggilan terbukti sampai ke httpx. Tugas 11.1 memeriksanya dengan `httpx.MockTransport`.
- **Nilainya terbatas.** Model yang tidak menjawab sudah dibatasi sekitar 15 detik per model. Paket B terutama memotong pola "lambat tetapi berhasil" dan kombinasi 503, yang belum pernah teramati. Waktu yang teramati paling lama 14 detik.
- **Risikonya:** `planner.py` baru diubah di PR #13. Run Gemini yang sah tetapi lambat bisa terpotong. Perubahan sesudah perekaman 30 Desember membuat video berbeda dari `main`.
- **Rekomendasi:** tunda Paket B, kecuali Paket A sudah selesai dan di-review sebelum 29 Desember dan P4 setuju. Bila ditunda, catat batas teoretis di atas sebagai keterbatasan.

## Correctness Properties

### Property 1: Klasifikasi waktu jual sesuai model acuan

*For all* `harvest_date`, `today` dengan `d` dari −60 sampai 60, `window_days` di {0; 0,5; 1,0; 1,5; 2,9; 3,0}, dan `lead_days` di {1, 2, 3, 5}, `assess_sale_timing` mengembalikan `days_to_harvest = (harvest_date − today).days`, `action` = `hold` bila d < 0, `warn` bila 0 ≤ d < lead, dan `proceed` bila d ≥ lead. `window_includes_today` bernilai true tepat ketika d − w ≤ 0 ≤ d + w.

**Validates: Requirements 1.1, 1.2, 1.3, 1.4, 1.5**

### Property 2: Tanggal WIB dari zona apa pun

*For all* instan waktu tiap 30 menit selama tiga hari di sekitar tengah malam WIB, dalam zona UTC, WIB, UTC+8, UTC−5, dan UTC+14, `wib_date(t)` sama dengan `t.astimezone(WIB).date()`.

**Validates: Requirements 1.6, 7.5**

### Property 3: Dispatch hanya bila waktu jual layak di kedua titik

*For all* 12 petak seed, Sisa_Hari_Panen draf di {−4, −1, 0, 1, 2, 3, 6}, dan jeda persetujuan di {0, 1, 4} hari, dengan keputusan `approve` tanpa edit, `dispatch_offers` dipanggil tepat ketika forecast andal, d saat draf ≥ 0, dan d saat persetujuan ≥ 0. Bila tidak dipanggil, status akhirnya `rejected_uncertainty` dan tidak ada interrupt yang menunggu.

**Validates: Requirements 2.1, 2.2, 3.1, 3.2, 3.7**

### Property 4: Penolakan Gate 1 selalu membatalkan

*For all* petak andal dan tanggal persetujuan dengan d dari −5 sampai 5, keputusan `reject` di Gate 1 menghasilkan status `cancelled` dengan entri terakhir `dispatch_offers_gate_1` `warning`, dan `dispatch_offers` tidak dipanggil.

**Validates: Requirements 3.4**

### Property 5: Restart tidak melewati validasi

*For all* petak andal yang draf-nya dibuat saat d = 5, tanggal persetujuan dengan d di {−3, −1, 0, 2, 4}, dan keputusan di {approve, reject}, hasil resume oleh instance graf baru yang berbagi checkpointer dengan instance pembuat draf sama dengan hasil resume oleh instance pembuat draf. Yang dibandingkan adalah status, jumlah panggilan dispatch, `uncertainty_alert`, dan urutan step trace.

**Validates: Requirements 3.5**

### Property 6: Prioritas guardrail statistik

*For all* tanggal dari 28 Desember 2026 sampai 20 Februari 2027 dan petak BRB-BLK-11 serta BRB-BLK-12, keluaran run sama dengan Guardrail_Statistik `main`: status, `reason`, `checklist`, `action_required`, dan step trace. Satu-satunya perbedaan adalah tanggal di `ticket_code`.

**Validates: Requirements 2.5**

### Property 7: Angka dan teks non-hold sama dengan `main`

*For all* petak andal dan tanggal dengan d dari 0 sampai 10, `forecast`, `allocations`, `route_geojson`, dan `logistics` di Gate 1 sama dengan hasil `forecast_harvest` dan `optimizer.plan_distribution` yang tidak diubah. Untuk d ≥ 3, teks dan status entri `predict_harvest_stats` sama dengan template `main`. Sesudah approve dengan edit acak (seed tetap), alokasi yang diteruskan ke dispatch sama dengan `apply_gate_1_edits`.

**Validates: Requirements 2.4, 3.3, 8.2**

### Property 8: Isi penahanan sesuai template dan kontrak

*For all* run yang ditahan karena waktu di Property 3, `reason` memuat kode petak, tanggal panen, tanggal hari ini, jumlah hari, dan frasa "Belum diketahui apakah". `reason` tidak memuat "interval", "derau", atau "±". `ticket_code` cocok dengan `VER-\d{8}-\d{3}` dan tanggalnya Hari_Ini_WIB. Semua step trace termasuk dalam enam nama kontrak, dan status termasuk dalam tujuh nilai kontrak.

**Validates: Requirements 4.2, 4.3, 4.4, 4.5, 4.8, 5.1**

### Property 9: Demo tersedia sepanjang masa penjurian

*For all* Hari_Ini_WIB dari 28 Desember 2026 sampai 19 Januari 2027 (seluruh domain, 23 hari), run dengan tujuan tanpa petak mencapai `waiting_gate_1` dengan alokasi tidak kosong.

**Validates: Requirements 8.5**

### Property 10: Batas waktu total planner (Paket B)

*For all* 200 skenario bangkitan `random.Random(seed)` yang berisi lama panggilan, galat 503, timeout, galat lain, dan lama tool call untuk dua model, waktu `Planner.plan` menurut jam palsu tidak melebihi anggaran ditambah lama tool call terpanjang di skenario itu. Tidak ada panggilan atau retry yang dimulai saat sisa anggaran kurang dari 1 detik, dan hasilnya selalu `Plan`.

**Validates: Requirements 9.1, 9.3**

### Property 11: Batas waktu per panggilan (Paket B)

*For all* panggilan `generate_content` di skenario Property 10, timeout yang diteruskan paling besar `min(gemini_timeout_seconds, sisa anggaran saat panggilan dimulai)`.

**Validates: Requirements 9.2**

### Property 12: Alasan fallback aman (Paket B)

*For all* skenario yang berakhir di planner deterministik, dengan pesan exception yang memuat penanda rahasia acak, `fallback_reason` tidak memuat penanda itu. Bila anggaran habis, alasannya sama dengan template anggaran waktu.

**Validates: Requirements 9.4**

### Property 13: Perilaku planner sama bila Gemini cepat (Paket B)

*For all* 200 skenario bangkitan dengan total waktu di bawah anggaran, `Plan` dari Planner dengan anggaran sama dengan `Plan` dari Planner tanpa anggaran, dan urutan model yang dicoba juga sama.

**Validates: Requirements 9.6**

## Testing Strategy

### Pustaka dan jumlah iterasi

- Property memakai pytest: enumerasi lengkap untuk domain tanggal dan `random.Random(seed)` untuk skenario planner. Setiap property punya paling sedikit 100 kasus. Pengecualiannya Property 9, yang mencakup seluruh domain 23 hari.
- Perkiraan jumlah kasus: P1 2.904, P2 sekitar 720, P3 252, P4 110, P5 100, P6 110, P7 sekitar 110, P8 semua penahanan dari P3, P10–P13 masing-masing 200.
- Setiap tes property diberi komentar `Property N: <judul>` dan nomor requirement.
- Graf diuji dengan `FakeRepo`, `InMemorySaver`, `Planner(None)`, dan `BuyerFlow` tiruan yang mencatat panggilan, tanpa database.

### Urutan kerja

1. Tulis tes eksplorasi Kasus A dan B serta Property 3 lebih dulu, lalu jalankan di `main` yang belum diubah. Hasil yang diharapkan: gagal dengan contoh balik Kasus A/B. Ini membuktikan tesnya benar-benar menangkap bug.
2. Tulis tes pelestarian (Property 4, 6, 7, 9 dan contoh Gate 2) dan jalankan di `main`. Hasil yang diharapkan: lulus.
3. Implementasikan Paket A, lalu jalankan semuanya.

### Berkas tes

| Berkas | Isi | Butuh DB |
| --- | --- | --- |
| `backend/tests/test_sale_window.py` (baru) | Property 1–2. Kasus tepi 1.8 dan 7.4 (23.59 dan 00.00 WIB). Pemeriksaan bahwa modul tidak mengimpor `app.agent`, `app.db`, atau `httpx` | Tidak |
| `backend/tests/test_agent_graph_sale_window.py` (baru) | Property 3–9. Contoh Kasus A dan B, `warn` hari ini dan 1 hari lagi, rentang mencakup hari ini, tepat 3 hari, semua petak lewat (26 Jan), checkpoint tanpa `sale_window`, forecast hilang, Gate 2 sesudah tanggal lewat tetap terkunci, jam yang sama untuk tiket dan trace, `monkeypatch` `now_wib`, total alokasi 2.500 kg | Tidak |
| `backend/tests/test_sale_window_api.py` (baru) | Integrasi dengan `app_client`: penahanan di `POST /runs` (Kasus A), penahanan di `approve-gate-1` (Kasus B) dengan respons 200 dan `offers` kosong, Gate 1 dan Gate 2 sesudahnya 409, 0 baris `offer_rounds`/`offers`, 0 panggilan `TelegramNotifier.send_offer` (spy), approve ganda tanpa baris tambahan, `warn` tetap mengirim tepat satu set penawaran. Opsional: restart dengan instance graf baru di atas PostgresSaver | Ya |
| `backend/tests/test_agent_api.py` (diubah) | Hanya fixture autouse yang menyematkan `app.agent.graph.now_wib` ke 28 Desember 2026 09.00 WIB | Ya |
| `backend/tests/test_planner_budget.py` (baru, Paket B) | Property 10–13. `GoalRejected` dengan anggaran aktif. Timeout per panggilan sampai ke httpx (`MockTransport`, `request.extensions["timeout"]`) | Tidak |

### Regresi dan pemeriksaan non-property

- Seluruh suite dijalankan dengan dan tanpa `TEST_DATABASE_URL`. Baseline: 187 lulus dengan DB, serta 131 lulus dan 56 dilewati tanpa DB.
- `git diff --stat main --` untuk `frontend/`, `backend/app/offers/`, `buyer_flow.py`, `routes_offers.py`, `routes_webhook.py`, `ndvi_forecast.py`, `optimizer.py`, `db/`, dan `seed_replica.py` harus kosong.
- `test_seed_always_has_plots_to_offer_until_judging_ends`, tes BRB-BLK-11/12, dan semua tes P4 tetap lulus tanpa diubah.
- Tinjauan teks untuk kriteria 4.3: tidak ada kalimat yang menyatakan bawang sudah dipanen atau terjual.
- Docker, CI, Gemini asli, dan produksi tidak diuji di spec ini. Uji itu dilakukan P4 sesudah PR dibuka.

## Dampak ke P2, P3, dan P4

- **P2 (data dan optimizer):** kode dan seed tidak berubah. Konsekuensi datanya: petak yang dipilih langsung akan ditahan sesudah tanggal panennya. Pilihan otomatis tidak terdampak sampai 21 Januari 2027.
- **P3 (dashboard):** kode tidak berubah. Penahanan sesudah Gate 1 tampil sebagai `RejectedOutcome`, dan bilah tahap kembali ke "Perkiraan, ditahan". Ini hanya kosmetik, dan teks khusus bisa ditambah sesudah penjurian. Catatan kuning `TimingNote` kini punya pasangan di backend.
- **P4 (alur pembeli, dokumen, deploy):** `buyer_flow.py` dan `app/offers/` tidak berubah. `dispatch_offers` hanya dicapai dari status `running`. P4 perlu meninjau perubahan `docs/api-contract.md`, `docs/architecture.md`, `docs/demo-script.md`, dan `docs/catatan-ai.md`, lalu men-deploy dan memperbarui `docs/uji-e2e.md`.

## Risiko regresi

| Risiko | Kemungkinan | Mitigasi |
| --- | --- | --- |
| Tes API gagal sesudah 11 Jan 2027 karena memakai jam sistem | Pasti tanpa mitigasi | Fixture autouse yang menyematkan tanggal (kriteria 7.3) |
| Teks trace `proceed` berubah tanpa sengaja | Rendah | Property 7 membandingkan dengan template `main` |
| `_after_gate_1` yang baru mengakhiri status lain | Rendah, karena hanya ada `running`, `cancelled`, dan `rejected_uncertainty` | Property 3 dan 4 |
| Checkpoint baru berisi `sale_window` tidak terbaca bila di-rollback | Rendah. LangGraph memulihkan channel menurut skema graf | Tugas opsional 8.5 menguji graf tanpa kunci itu di atas checkpoint yang memuatnya |
| Tanggal di peramban dan di server berbeda dekat tengah malam | Rendah, karena keduanya WIB | Hanya peringatan di peramban. Keputusan ada di server |
| BRB-WNS-01 dari poster ditahan saat juri mencobanya sesudah 11 Jan | Pasti bila dipilih langsung | Catatan di `demo-script.md` dan proposal. Alasan penahanan menjelaskan sendiri |
| Server mati di antara `approval_gate_1` dan `dispatch_offers` | Sangat rendah | Tidak ada jalur resume otomatis. Dicatat sebagai risiko sisa |

## Estimasi kompleksitas

| Paket | Kode | Tes | Dokumen | Waktu kerja |
| --- | --- | --- | --- | --- |
| A | Sekitar 50 baris `sale_window.py`, 80–100 baris `graph.py`, 1 baris `state.py` | Sekitar 350 baris di tiga berkas baru, 6 baris di `test_agent_api.py` | 4 dokumen, masing-masing beberapa baris | 3–5 jam termasuk review |
| B | 60–80 baris `planner.py` | Sekitar 200 baris | 1–2 dokumen | 2–4 jam |

## Rencana rollback

- Paket A dan B dikerjakan di dua branch lokal dari `main`: `feat/p1-sale-window-guard` dan `feat/p1-planner-time-budget`. Masing-masing menjadi satu PR yang bisa dibatalkan dengan `git revert` commit merge-nya.
- Tidak ada migrasi database, perubahan skema, perubahan seed, atau variabel env baru. Rollback cukup revert kode lalu deploy ulang oleh P4.
- Run yang sudah ditahan tetap berstatus `rejected_uncertainty` sesudah rollback. Run yang sedang menunggu Gate 1 kembali ke perilaku lama, yaitu tanpa Validasi_Kedua.
- Bila Paket B memotong run Gemini yang sah di produksi, cara tercepatnya adalah revert PR Paket B saja. Paket A tidak ikut terdampak.

## Persiapan penguasaan kode P1

Kepemilikan kode bernilai 25% di Tahap Final. Urutan baca berikut memakai kode `main`, bukan branch Sesi 2.

| Urutan | Berkas dan bagian | Yang harus bisa dijelaskan |
| --- | --- | --- |
| 1 | `graph.py`: docstring, `build_agent_graph`, `_after_prediction`, `_after_gate_1` | Urutan node, tiga `interrupt()`, dan satu-satunya jalan ke `dispatch_offers` |
| 2 | `graph.py`: `approval_gate_1`, `apply_gate_1_edits`, `approval_gate_2` | Node dijalankan ulang dari awal saat resume. Bagaimana edit menghitung ulang ongkos dan margin. Dari mana kode `ORD-BRB-…` dibuat |
| 3 | `routes_agent.py`: `create_run`, `_run_lock`, `_pending_gate`, `_validate_gate_1_edits` | Kunci advisory, resume memakai id interrupt, dan semua kode galat Gate 1 |
| 4 | `run_store.py`: `RunSyncedGraph` | Mengapa `agent_runs` disinkronkan sesudah setiap `invoke`, dan apa yang dilakukan `discard` |
| 5 | `planner.py`: `check_goal`, `deterministic_plan`, `_nearest_harvest`, `GeminiPlanner.plan`, `_generate`, `Planner.plan` | Alasan `GoalRejected`, kunci urutan `(lewat, < 3 hari, jarak, kode)`, `submit_plan` kedua karena `_nearer_plot_note`, retry 503, dan urutan fallback |
| 6 | `tools.py` | Mengapa semua tool baca-saja dan tidak ada tool pengirim penawaran |
| 7 | `ndvi_forecast.py` (dari PR #6) | Rumus double logistic, parameter A dan tau, CI dari kovarians t(n−2), ambang ±3 hari, dan cakupan uji balik 68% |
| 8 | `buyer_flow.py` (P4, hanya dibaca) | Idempotensi `create_offers` dan cara `continue_run` melanjutkan `wait_for_buyers` |

Pertanyaan latihan:
- Apa yang terjadi bila server restart saat run menunggu Gate 1?
- Mengapa resume tidak boleh memakai nilai polos?
- Dari mana angka ±1,5 hari BRB-WNS-01 berasal, dan apa arti cakupan 68%?
- Mengapa BRB-BLK-11 ditahan padahal tanggal panennya masih jauh?
- Apa yang dikerjakan Gemini, dan angka apa yang tidak pernah berasal dari Gemini?
- Sesudah spec ini: apa beda ketidakpastian statistik, kelayakan waktu jual, masa berlaku penawaran, dan ketersediaan aktual?
