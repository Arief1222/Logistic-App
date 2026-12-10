# Monitoring Center 2.0 — catatan perubahan

## 2.0.2
### OCR: Tesseract → PaddleOCR
- Semua OCR server memakai **PaddleOCR PP-OCRv5** (`app/core/ocr.py`): Absen OCR, stempel waktu foto Absen WA, tabel kuota
  Rekap Permintaan, foto memo Gateway, dan kontrak PDF hasil scan. Tesseract (program & `pytesseract`) tidak dipakai lagi.
- Absen OCR membaca gambar **sekali**, lalu teks tiap sel diambil dari posisi kata (lebih cepat & lebih akurat, mis. "SITI AMINAH"
  tidak lagi terbaca "SIT AMINAH"). Centang tetap dibaca dari piksel tinta.
- Stempel foto WA: separuh bawah foto berwarna dibaca sekali; bila tidak terbaca, cara lama (beberapa potongan) dipakai.
- Pengaturan `.env`: `OCR_MODEL` (mobile/server), `OCR_THREADS`, `OCR_MIN_SCORE`, `OCR_MKLDNN`. `TESSERACT_CMD`/`ABSENSI_OCR_LANG` dihapus.
- Docker: model diunduh saat build (server tidak perlu internet saat berjalan); image amd64 & arm64 (Oracle Ampere A1).
  RAM API minimal ±1,5 GB.
### Extension WA Tools 1.2.0 (gabungan Absen WA + WA Tools)
- Popup: pilih **Monitor Absensi** atau **Rekap Permintaan**.
- Rekap Permintaan dari WA Tools 1.0 dipindahkan: gambar dibaca PaddleOCR di server, hasil (permintaan teks + tabel kuota)
  dikirim otomatis ke dashboard. WA Tools 1.0 bisa dihapus dari Chrome (data rekapnya di browser tidak ikut pindah).
- **Seret & lepas** gambar tabel kuota ke panel Rekap di WhatsApp Web, ke tombol Rekap, atau ke popup; tempel gambar (Ctrl+V) juga bisa.
- Status extension (grup, WhatsApp, monitoring, antrian, jumlah pesan, rekap) dilaporkan ke dashboard tiap ±1 menit.
### Dashboard — Absen WA seperti extension
- Tab **Ringkasan · Foto absen · Teks · Lainnya · Rekap permintaan**.
- **Ringkasan**: angka pesan di server + kartu tiap extension (aktif/tidak, grup dipantau, antrian, galat terakhir).
- **Teks / Lainnya**: pesan teks & dokumen dari grup, filter tanggal/grup/cari.
- **Rekap permintaan**: daftar permintaan dengan status (Baru → Diproses → Selesai / Abaikan + catatan), teks rekap siap salin
  (sama dengan panel extension), tabel kuota dari gambar, ekspor **Excel**, **seret & lepas gambar** ke halaman (dibaca PaddleOCR),
  dan tempel pesan WhatsApp (termasuk hasil Ekspor chat) untuk diurai.
- API baru: `/api/v1/absen-wa/rekap` (+ `/status`, `/delete`, `/save`, `/upload-ocr`, `/export`), `/api/v1/absen-wa/extensions`;
  untuk extension: `/api/v1/absen-wa/rekap/ocr`, `/rekap/sync`, `/heartbeat`. Migrasi database 11 (`rekap_permintaan`).

## 2.0.1
### Tampilan atas
- Menu ringkas (layar 901–1024 px) tidak lagi menampilkan label menu yang terpotong.
- Judul panjang di bar atas dipotong rapi; nama pengguna tetap satu baris (peran disembunyikan di layar sedang).
- Gateway: kepala modul ganda dihapus (judul sudah di bar atas) — tinggal nama klien, zoom, dan periode;
  semua grup tab terlihat (turun baris bila perlu) dan rata kiri; di layar sempit tab digeser dengan tanda bayangan.
- SCM: pita "PT Shelter Indonesia Gemilang" sejajar dengan kartu isi.
- Profil & Akun: kartu identitas selebar halaman, nama tidak terlipat per kata.
- Persetujuan di ponsel: tab status & filter bisa digeser, tidak terpotong.
- Blok putih kosong di bawah modul proyek yang pendek dihapus; panel Proses tanpa proses aktif jadi tombol kecil.
### Absen WA — alamat server & token untuk extension
- Pengaturan extension menampilkan **Alamat server** (dengan tombol Salin) — dari `PUBLIC_BASE_URL` atau alamat dashboard.
- Setelah **Buat kunci**: **Kode sambung** (alamat + kunci sekaligus), **Alamat server**, dan **Kunci (token)** masing-masing bisa disalin,
  plus "Salin alamat + kunci".
- Extension 1.1.0: kotak **Kode sambung** — tempel sekali, alamat & kunci terisi otomatis (juga menerima teks "Alamat server: … Kunci: …").
  Paket extension kini ikut di server (`backend/static/extension/monitoring-center-absen-wa.zip`, tombol "Unduh extension").
- API: `GET /api/v1/absen-wa/status` → `server_url`; `POST /api/v1/absen-wa/keys` → `server`, `connect_code`.
### Oracle Cloud
- `deploy/oracle-cloud/`: `setup.sh` (Docker, firewall VM, swap, `.env` acak, domain sendiri atau `<IP>.sslip.io`, HTTPS, cadangan harian),
  `update.sh`, `backup.sh`, `restore.sh` (pindah data dari server lama), dan panduan langkah demi langkah.
- `docker-compose.yml`: batas CPU/RAM bisa diatur (`API_CPUS`, `API_MEM`, `DB_MEM`) agar cocok dengan ukuran VM.

## Struktur
- Backend FastAPI dipecah per domain (`backend/app/domains/*`), frontend baru React + TypeScript (`frontend/`).
  API & database sama dengan V62. Lihat `MIGRASI-V62-KE-2.0.md`.

## Proses latar belakang
- Panel **Proses** (pojok kanan bawah): impor Excel, impor ZIP PKHL, ekspor data & log, persetujuan impor ZIP,
  serta proses modul Gateway/SCM berjalan di latar belakang — dialog langsung tertutup, hasil ditinjau/diunduh dari panel.
- Backend: `start_file_job()`; `POST /api/v1/export` menerima `"as_job": true`, `GET /api/v1/auth/audit/export?as_job=true`.

## Absen OCR — pilihan karyawan otomatis & label
- Pilihan karyawan **tidak pernah dikosongkan otomatis** ("lewati" hanya bila dipilih sendiri):
  - **Cocok** (hijau): nama sama persis / ejaan yang pernah dikoreksi → karyawan itu langsung dimasukkan.
  - **Mirip** (kuning, perlu dicek): kemiripan ≥ 70% (`ABSENSI_OCR_MIRIP`) → kandidat terdekat sudah dipilih, mis. "SITI AMINAH (mirip 91%)".
  - **Karyawan baru** (kuning, perlu dicek): tidak ada di daftar → "+ Karyawan baru: NAMA" (nama hasil baca OCR).
  - **Nama tidak terbaca** (kuning): "+ Karyawan baru" — nama wajib diketik sebelum diterapkan.
- Tombol ✓ di baris kuning = sudah dicek (pilihan tetap). Mengganti pilihan juga menghapus tanda kuning.
- Sebelum diterapkan, baris kuning yang belum dicek ditampilkan untuk konfirmasi; bila disetujui, ikut dimasukkan sesuai pilihannya.
- **Gateway** kini juga bisa menambah karyawan baru dari OCR (wajib NIK 16 digit + jenis Reguler/PHL); masuk ke daftar karyawan proyek
  lalu tersinkron ke Master Data. Di SCM, NIK & jenis untuk karyawan baru boleh diisi.
- Ejaan hanya dipelajari sebagai alias dari baris yang sudah dicek (tebakan "Mirip" yang belum dicek tidak disimpan sebagai alias).
- Hasil baca lama (sebelum 2.0) otomatis diberi label saat dibuka; klik "Baca ulang" untuk pencocokan "Mirip" yang lengkap.
