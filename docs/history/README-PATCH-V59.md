# Patch V59 — Import ZIP PKHL harian, Template Ekspor Absensi, Gateway = GW.html, verifikasi SCM, nama "Gateway", progres X/N

## ⚠ Sebelum memperbarui

1. **Buat dan unduh cadangan** di versi lama (Pengaturan → Pengguna & Akses → *Buat cadangan sekarang* → *Unduh*).
2. Ganti folder `backend` dengan versi ini, lalu jalankan seperti biasa. Migrasi database **4–7** berjalan otomatis saat
   server menyala (tercatat di Pengaturan → Migrasi). Tidak ada paket Python baru di `requirements.txt`.
3. Tambahkan pengaturan baru di `.env` (opsional — nilai bawaan dipakai bila tidak diisi):

   | Variabel | Bawaan | Fungsi |
   |---|---|---|
   | `PKHL_ZIP_MAX_MB` | `200` | Batas ukuran ZIP PKHL yang diunggah |
   | `PKHL_ZIP_MAX_FILES` | `2000` | Batas jumlah file di dalam ZIP |
   | `PKHL_RETENTION_MONTHS` | `6` | PKHL harian + lampiran yang lebih tua dari N bulan dihapus otomatis |
   | `PKHL_RETENTION_HOUR` | jam cadangan | Jam (WIB) tugas pembersihan harian |

   `PKHL_PURGE_DAYS` (pembersihan PDF yang dihapus) tetap berfungsi seperti sebelumnya.
4. Hak akses baru **Template Ekspor** (Lihat/Edit) muncul di Pengguna & Akses. Bawaan: Relation Officer & akun kunci = Edit,
   peran lain = Tidak ada (mereka tetap bisa **memilih** template saat ekspor bila punya akses Gateway/SCM).
5. Uji di server: `pip install pytest` lalu `cd backend && python -m pytest -q tests` dan `node --test tests/js/*.test.js`.

## A. Import PKHL harian dari ZIP

- Halaman **PKHL → Impor** kini menerima **.zip** (folder per NIK 16 digit berisi `kontrak.pdf`, `surat_pernyataan.pdf`,
  `perjanjian_bersama.pdf`, `ktp.jpg`, `foto_masuk.jpg`; folder induk tunggal otomatis dilewati).
- Pratinjau 5 tahap: kontrak & surat pernyataan dibaca (nomor, nama, NIK, jenis kelamin, tempat & tanggal lahir, alamat, HP,
  rekening & bank, site, **tanggal kerja**, upah), NIK dicocokkan silang (folder ↔ kontrak ↔ surat). Status per NIK:
  *Karyawan baru · PKHL baru · Dilengkapi · Duplikat · Konflik · Error*. NIK, HP, dan rekening disamarkan di pratinjau, log, dan job.
- **Karyawan belum ada → otomatis dibuat di Master Data** (posisi PHL) setelah disetujui; karyawan lama **tidak ditimpa** —
  hanya kolom kosong yang dilengkapi, perbedaan ditampilkan sebagai catatan.
- Site di kontrak yang belum terdaftar: **pilih site saat impor** (site yang ada, atau tambah site baru) — sesuai jawaban Anda.
- Lampiran tersimpan per PKHL dan bisa dibuka dari Master Data/PKHL (gambar di jendela, PDF di tab baru; tercatat di log).
- Impor ulang ZIP yang sama → **Duplikat**; ZIP hari berikutnya → PKHL baru untuk tanggal kerja itu.
- **Simpan 6 bulan:** PKHL harian & lampirannya lebih tua dari `PKHL_RETENTION_MONTHS` dihapus otomatis tiap hari; Master Data
  dan **KTP terbaru** tiap karyawan tetap ada. Panel di halaman PKHL menampilkan jadwal + tombol *Jalankan sekarang* (akun kunci).
- **Keamanan ZIP:** batas ukuran & jumlah file, tolak path absolut / `..` (zip slip), symlink, file terenkripsi, rasio kompresi
  berlebihan (zip bomb), ekstensi palsu (cek isi file: PDF/JPEG/PNG), file sistem (`__MACOSX`, `.DS_Store`, `Thumbs.db`) dilewati.
  Nama file disimpan acak. Hak akses site berlaku.

## B. Template Ekspor Absensi (bisa diedit dari dashboard)

- Menu **Gateway** (kartu *Export Excel* → *Template Ekspor*) dan **SCM** (*Template Ekspor* / *Ekspor absensi (template)*).
- Daftar template: **Buat · Duplikat · Ubah · Jadikan default (per Gateway / proyek SCM) · Riwayat versi (kembalikan) ·
  Arsipkan · Hapus** (hanya yang diarsipkan). Editor berupa formulir per bagian: Sheet, Judul (3 baris + variabel),
  Kolom identitas (seret untuk mengurutkan), Kolom tanggal & peta kode, Ringkasan, Rekap bawah, Kolom nilai bantu, Gaya &
  cetak, Pencocokan. **Lihat JSON** hanya untuk admin. **Pratinjau langsung** mirip Excel (±10 baris; NIK/rekening disamarkan;
  data contoh bila belum ada absensi) dan **Unduh contoh .xlsx**.
- Template bawaan:
  - **Bawaan V58** — format ekspor lama, hasilnya **sama persis** dengan V58 (diuji sel per sel: nilai, rumus, gaya, gabungan
    sel, lebar, pengaturan cetak). Endpoint lama `/api/v1/shelter/gw/export-attendance.xlsx` tetap jalan (parameter baru
    opsional `template_id`; tanpa itu dipakai template default Gateway tsb.).
  - **Gateway Madiun** — PROCESSING MDN / PHL MDN / LEMBUR MDN, kode A/B, **hari A/B dihitung 2** pada TOTAL HADIR (jawaban Anda).
  - **Gateway Malang** — PROCESSING MLG / PHL MLG / LEMBUR MLG, isi "H", rekap bawah SHIFT TRANSISI (P) / SHIFT A (H) /
    SHIFT B (B) / MIDDLE A (S) / MIDDLE B (M) + TOTAL LEMBUR.
  - **Bawaan SCM** — status H/I/S/A per proyek, total hadir = jumlah H (rumus gaji/payroll SCM tidak disentuh).
- Kesalahan file manual yang **tidak terulang**: judul basi (bulan/Gateway salah), tanggal header bulan lain, label hari salah
  (dihitung sistem), XLOOKUP ke sheet bantu (DOJ diisi langsung dari Master Data), TOTAL LEMBUR ke sheet/bulan lain (selalu
  sheet lembur di file & periode yang sama), rentang rekap terpotong/`#REF!`, sheet "LEMBUR MDN" di file Malang.
- **Padanan nama** (pengganti Sheet4/Sheet5): nama di absensi ↔ NIK Master Data, dikelola di tab *Padanan nama*. Yang tidak
  cocok tetap muncul dengan nama dari absensi dan masuk sheet **PERIKSA** (tidak dibuang diam-diam).
- **Impor absensi harian Gateway** (jawaban "Ya, tambahkan impor"): file **Laporan Kehadiran** mesin absen (Reguler, jam In/Out)
  dan **TANGGAL … SHIFT A/B** (PHL). Pratinjau → pilih proyek tujuan → Terapkan. Data yang sudah ada tidak ditimpa; anggota
  proyek baru ditambahkan; **Jam Out** disimpan terpisah sebagai sumber **lembur** (lembur = Jam Out − jam selesai shift,
  dibulatkan ke bawah, minimal 60 menit — bisa diatur di template). Sheet lembur hanya dibuat bila ada Jam Out.
- Pertanyaan terbuka B.9 dijadikan **pengaturan template**: (1) Malang "H" atau 5 shift → peta kode *Shift bernama* + jam masuk;
  (2) PHL Malang tanpa NIK → padanan nama aktif; (3) lembur → hanya dari data Jam Out.
- Data rekening & HP di kolom identitas **selalu disamarkan** (ekspor data penuh tetap lewat alur ekspor data penting yang ada).
- Audit: `export_template_created/updated/archived/unarchived/default_set/deleted` (duplikat tercatat sebagai *created*), `attendance_template_exported`
  (template + versi), `gw_attendance_exported` (+ template), `name_alias_saved/deleted`, `gw_daily_imported`.

## C. Gateway disamakan dengan GW.html (tampilan tetap)

Semua fungsi GW.html dipindahkan ke modul proyek (jawaban: "gunakan semua fungsi yang ada di GW.html, namun tampilannya tetap"):
- **Reguler** (`calcReg`) untuk layar/INVOICE REG, `regSubWb` untuk Excel payroll & invoice Reguler (KPI, denda QC, PPh 21 TER, peakseason).
- **PHL event**: `isSea`, `unsubPeak`, `watchPeak`, `evCfg`, `calcEv`, `evLines`; **memo peakseason** manual & otomatis
  (PDF/foto: teks dibaca seperti pembaca PKHL; bila bukan teks → OCR lokal; Claude API dipakai bila dikonfigurasi). pdf.js dari CDN
  di GW.html tidak dipakai — memo dibaca server.
- **Kernet**: `calcKer` + `kerFull2` (PPh 21 TER, Excel format baku, form Pengaturan KX).
- **Penutup invoice** (fee 5,5 %, PPN 11 % dari fee, PPh 23 −2 % dari fee), **Payroll PHL** 2 periode (`payrollWb`) dan
  Payroll/Invoice Reguler — aturan "payroll hanya SCM" diganti sesuai jawaban Anda.
- Fitur lain GW.html ("Pindahkan semua"): status I/A di rekap (`cycle`), ubah nama/NIK/HP (`renameNik`, `quickEdit`),
  `parseLine`, `learnPhrase`, `rincianSheet`, `viewRekap`, `bkPanel`, `syncDate`.
- Hasil perbandingan: GW.html berisi 475 definisi fungsi/konstanta; setelah dipindahkan **semuanya identik**, kecuali yang
  memang milik platform proyek (render/kartu/beranda proyek, daftar site, buka proyek, isi awal pengaturan, penyimpanan
  server `__wrap`/`initStore`/`p.set`, pembuat Excel `xlsxCore` → ExcelJS-lite + `/api/v1/xlsx/build`, zoom).
- Uji (`tests/js/gateway_calc.test.js`, 18 uji): Gaji, Invoice, dan isi **12 file Excel** (KERNET baku, INVOICE EVENT SEA baku,
  Rekap Kernet, INVOICE REG/EVENT, PAYROLL PHL SEA/SUB × 2 periode, PAYROLL & INVOICE Reguler SEA/SUB, INVOICE EVENT SUB)
  **sama dengan GW.html sampai rupiah**, dan semua rumusnya terhitung di LibreOffice tanpa error.

## D. SCM — verifikasi saja

Logika SCM **tidak diubah**. Perbandingan dengan SCM.html (`tests/js/scm_calc.test.js`: hadir, jam kurang, telat, tarif khusus,
12 jam, BPJS → Gaji, Payroll, Invoice, Excel): **tidak ada perbedaan**.

## E. Nama tampilan "GW SUB / GW SEA" → "Gateway"

- Semua teks tampil, judul, tombol, pesan, label menu & hak akses, laporan, dan **nama file unduhan** memakai "Gateway"
  (mis. `ABSENSI-Gateway-SUB-2026-11.xlsx`). Nama Gateway lama yang tersimpan "GW …" ditampilkan sebagai "Gateway …" tanpa migrasi.
- **Tidak berubah:** kunci data & prefiks (`''`, `sub_`, `sub_pagi_`, `config--proyekgw`), nilai `SUB`/`SEA`, endpoint API,
  kode area tagihan (`GW SEA99A`, `GW SUB99A`, `DSO SUB001D`), variabel `{gw_kode}`/`{gw_nama}`, izin `export_gw_attendance`,
  nama sheet preset (PROCESSING MDN/MLG, PHL MDN/MLG), dan **nama site** "GW SEA"/"GW SUB" di Master Data (jawaban: tidak diganti).
- Alat bantu: `backend/tools/rename_gateway.py` (bagian data dilindungi penanda `/* V59-DATA */`).

## Progres X/N di semua proses panjang

Satu sistem job (`jobs` + `GET /api/v1/jobs/{id}` → `stage_no, stage_total, stage_label, done, total, percent, status, message,
errors[]`); job hanya terlihat oleh pembuatnya (atau akun kunci) dan dibersihkan otomatis setelah 24 jam. Dipakai untuk:
impor ZIP PKHL (5 tahap) & penerapannya (3 tahap), pembersihan 6 bulan (2 tahap), ekspor dengan template (4 tahap, diakhiri
"Ekspor selesai 3/3 sheet — 98 karyawan, 2 masuk PERIKSA"), impor absensi harian, **impor Excel PKWT/PKHL/BPJS/karyawan**
dan **baca dokumen (isi tanggal otomatis)**. Unggahan menampilkan persen dari browser; job aktif dilanjutkan setelah halaman di-refresh.
Endpoint lama tetap menjawab seperti dulu bila tidak memakai parameter baru `as_job`.

## Hasil uji

| Bagian | Uji | Hasil |
|---|---|---|
| Semua (Python) | `python -m pytest -q tests` | 155 lulus, 2 dilewati (uji manual file contoh asli) |
| C & D (JS) | `node --test tests/js/*.test.js` | 21 lulus |
| B — identik V58 | `tests/test_v59_export_templates.py` (6 skenario: bulan, rentang lintas bulan, satu proyek, tanpa shift, shift lain, setelah validasi) | sama sel per sel |
| B — rumus | LibreOffice recalc: preset Madiun/Malang, Bawaan V58, Bawaan SCM, 12 Excel Gateway; struktur bulan 28/29/31 hari | 0 `#REF!` / `#NAME?` / XLOOKUP |
| A — ZIP contoh asli | `PKHL_SAMPLE_ZIP=…/kehadiran-18085-….zip pytest -k manual` | 4 NIK terbaca, tanggal kerja 2026-12-04 |
| Impor harian contoh asli | `GW_DAILY_SAMPLE_DIR=… pytest -k manual` | 6 file terbaca |

## Catatan file contoh Excel (Madiun & Malang)

Judul basi ("AGUSTUS 2024", "SEPTEMBER 2026"), tanggal header Oktober di file Malang, `XLOOKUP` DOJ ke Sheet4 (Madiun),
124 sel `#REF!` di rekap Malang, rentang rekap terpotong di Madiun, sheet "LEMBUR MDN" di file Malang, PHL Malang tanpa NIK.
Semuanya sudah ditangani preset (lihat B). Rumus TOTAL HADIR Madiun mengikuti Excel Madiun (`*A*` + `*B*` → hari A/B = 2).

## Yang tidak bisa dikerjakan / perlu diketahui

1. **Lembur shift malam**: di file Laporan Kehadiran contoh, Jam Out shift malam selalu "-" (pulang keesokan pagi tidak
   tercatat di file yang sama), jadi lembur shift malam tidak dihitung — tidak dikarang.
2. **Jam masuk 5 shift Malang** tidak ada di file contoh → preset Malang memakai "H"; isi jam per shift di editor bila perlu.
3. **Data asli di file contoh** (ZIP PKHL, file harian) tidak dimasukkan ke folder uji karena berisi data pribadi; uji otomatis
   memakai data rekaan, file asli diuji manual lewat variabel lingkungan (lihat tabel uji).
4. Lingkungan pembuatan paket tidak bisa memasang paket dari internet, jadi uji API dijalankan dengan tiruan kecil FastAPI;
   mohon jalankan ulang `pytest` di server Anda (FastAPI asli) sebelum dipakai produksi.
5. Baca memo/kontrak berupa foto memerlukan Tesseract (bahasa `ind`+`eng`) di server, sama seperti pembaca PKHL.

## Daftar file

Baru: `backend/jobs.py`, `pkhl_zip.py`, `gw_memo.py`, `gw_daily_import.py`, `export_render.py`, `export_schema.py`,
`export_presets.py`, `scm_export.py`, `sections/15_jobs.py` … `20_template_ekspor.py`, `assets/v59.js`, `assets/v59-template.js`,
`assets/v59.css`, `tools/rename_gateway.py`, uji `tests/test_v59_*.py`, `tests/js/*`, `tests/xlsx_compare.py`,
`tests/v59_fixtures.py`, `tests/v58_ref/` (salinan ekspor V58 sebagai acuan uji), `tests/data/GW.html`, `tests/data/SCM.html`.
Diubah: `migrations.py` (4–7), `gw_export.py`, `contract_reader.py`, `xlsx_service.py`, `sections/02,04,05,07,08,09,10,13,14`,
`assets/app.js`, `dashboard.html`, `modules/gw/module.js`, `modules/gw/module.css`, `modules/scm/module.js`, `.env*.example`.
Tangkapan layar: `docs/screenshot-v59/`.
