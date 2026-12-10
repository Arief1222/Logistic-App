# Monitoring Center 2.0

Sistem internal untuk **Master Data karyawan, BPJS, PKWT, PKHL, Persetujuan, Pengguna & Akses, Log Aktivitas**, serta
**proyek Gateway & SCM** (absensi → gaji → payroll → invoice).

Versi 2.0 adalah restrukturisasi dari V62: backend dan frontend dipisah, dan setiap domain bisnis punya foldernya sendiri.
API, database, dan aturan bisnis **tidak berubah** — semua endpoint lama tetap ada di alamat yang sama, dan 202 uji
backend + 29 uji perhitungan Gateway/SCM tetap lulus.

| Bagian | Teknologi |
|---|---|
| Backend | Python 3.11+, **FastAPI**, PostgreSQL 16 (psycopg 3), PaddleOCR (PP-OCRv5) |
| Frontend | **React 18 + TypeScript**, Vite, React Router, TanStack Query |
| Deploy | Docker Compose: `db` (PostgreSQL) · `api` (FastAPI) · `web` (Caddy: React + HTTPS + proxy `/api`) |

## Struktur folder

```
monitoring-center/
├── backend/                     FastAPI
│   ├── app/
│   │   ├── main.py              create_app(): middleware, router, lifespan (penjadwal)
│   │   ├── bootstrap.py         urutan persiapan saat start: folder data, skema, migrasi, pembersihan
│   │   ├── api/router.py        gabungan router semua domain (urutan pencocokan path dijaga)
│   │   ├── core/                config, database, dbcompat (pool PostgreSQL), migrasi, job X/N, xlsx, utilitas berkas
│   │   ├── domains/             satu folder per domain — service.py (logika) + router.py (endpoint HTTP)
│   │   │   ├── auth/            login, sesi, peran, matriks hak akses, dependency `auth`
│   │   │   ├── account/         profil, sesi aktif, 2FA, pemulihan, aktivasi
│   │   │   ├── users/           kelola akun, peran tambahan, hak akses per peran
│   │   │   ├── registration/    pendaftaran akun mandiri
│   │   │   ├── audit/           log aktivitas berantai (hash), ekspor, arsip
│   │   │   ├── notifications/   email SMTP + notifikasi dalam aplikasi
│   │   │   ├── approvals/       persetujuan dua orang (maker-checker)
│   │   │   ├── employees/       Master Data, folder site, impor massal, antrean Blacklist
│   │   │   ├── documents/       aturan bersama PKWT/PKHL/BPJS, impor tautan, baca masa berlaku, dedupe
│   │   │   ├── bpjs/ pkwt/ pkhl/   masing-masing dokumen (PKHL: impor ZIP harian & retensi 6 bulan)
│   │   │   ├── contracts/       dokumen dari templat & penomoran otomatis
│   │   │   ├── projects/        penyimpanan modul Gateway/SCM, sinkron karyawan, state SCM, Excel
│   │   │   ├── gateway/         ekspor absensi, memo peakseason, impor absensi harian
│   │   │   ├── export_templates/   template ekspor absensi (versi, pratinjau)
│   │   │   ├── absensi_ocr/ absen_wa/   absensi dari foto (PaddleOCR) & dari extension WhatsApp
│   │   │   ├── overview/ search/ reports/ invoices/ exports/ jobs/ backup/ digest/ system/
│   │   └── tasks/scheduler.py   cadangan harian, ringkasan harian, tugas berkala
│   ├── scripts/                 pemeliharaan server (python -m scripts.<nama>)
│   ├── tests/                   pytest (butuh PostgreSQL)
│   ├── static/extension/        paket extension Chrome WA Tools (.zip)
│   └── Dockerfile, requirements*.txt, .env.example, START.bat
├── frontend/                    React + TypeScript
│   ├── src/
│   │   ├── app/                 App, rute, navigasi, layout (sidebar, header), tema
│   │   ├── shared/              klien API, sesi & hak akses, komponen UI, format tanggal/angka
│   │   ├── features/<domain>/   halaman per domain: overview, alerts, employees, bpjs, pkwt, pkhl, contracts,
│   │   │                        approvals, users, audit, account, notifications, search, imports, exports,
│   │   │                        jobs, projects (Gateway/SCM)
│   │   └── styles/              design system (token warna, tipografi, komponen)
│   ├── public/legacy/           modul hitung Gateway & SCM (lihat "Modul proyek" di bawah)
│   ├── tests/legacy/            uji Gateway vs GW.html & SCM vs SCM.html (node --test)
│   └── Dockerfile, package.json, vite.config.ts
├── extension-absen-wa/          source extension Chrome WA Tools (WXT): Monitor Absensi + Rekap Permintaan
├── docs/                        catatan migrasi & riwayat versi V57–V62
├── deploy/oracle-cloud/      setup.sh, update.sh, backup.sh, restore.sh, README (panduan Oracle Cloud)
├── docker-compose.yml, Caddyfile, .env.example
└── START.bat                    menjalankan di Windows (satu proses)
```

## Menjalankan

### Pengembangan (dua terminal)

```bash
# 1. Backend — http://127.0.0.1:8000  (butuh PostgreSQL; isi DATABASE_URL di backend/.env)
cd backend
python -m venv .venv && . .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -r requirements-dev.txt
cp .env.example .env
uvicorn app.main:app --reload

# 2. Frontend — http://127.0.0.1:5173  (permintaan /api diteruskan ke backend)
cd frontend
npm install
npm run dev
```

Akun pertama yang mendaftar menjadi **Relation Officer utama (akun kunci)**.

### Windows (satu proses, tanpa Node.js)

Paket ini sudah menyertakan hasil build frontend (`frontend/dist`). Jalankan **`START.bat`** di folder utama: backend
dipasang di `.venv`, lalu aplikasi terbuka di <http://127.0.0.1:8000/> — backend menyajikan React sekaligus API.
Setelah mengubah kode frontend, build ulang dengan `cd frontend && npm install && npm run build`.

### Produksi di Oracle Cloud (disarankan)

Satu VM Oracle Cloud (Ampere A1, *Always Free*) menjalankan dashboard, API, database, dan HTTPS sekaligus. Dashboard
dan extension Absen WA terhubung ke alamat yang sama. Panduan lengkap: **[deploy/oracle-cloud/README.md](deploy/oracle-cloud/README.md)**.

```bash
sudo bash deploy/oracle-cloud/setup.sh absen.perusahaan.id   # tanpa domain: otomatis <IP>.sslip.io
```

### Produksi (Docker, server lain)

```bash
cp .env.example .env                 # isi DOMAIN dan POSTGRES_PASSWORD
cp backend/.env.example backend/.env # sesuaikan bila perlu (SMTP, OPENAI/CLAUDE key, dll.)
docker compose up -d --build
```

Caddy mengurus HTTPS otomatis, menyajikan React, dan meneruskan `/api/*` serta `/health` ke FastAPI.
Data tersimpan di volume `pg_data` (database) dan `app_data` (berkas unggahan, cadangan).

### Uji

```bash
cd backend  && python -m pytest -q                 # 202 lulus, 3 dilewati (butuh PostgreSQL, lihat tests/conftest.py)
cd frontend && npm test && npm run test:legacy     # unit test React + 29 uji perhitungan Gateway/SCM
cd frontend && npm run typecheck && npm run build
```

## Memperbarui dari V62

1. **Cadangkan database** (Pengaturan → Pengguna & Akses → Buat cadangan) seperti biasa.
2. Database tidak perlu dimigrasi: skema & data V62 dipakai apa adanya.
3. Ganti folder proyek dengan versi ini. Salin `backend/.env` lama ke `backend/.env` baru, dan pindahkan folder
   `backend/data` lama (bila memakai penyimpanan berkas lokal).
4. Perintah server berubah: `uvicorn main:app` → **`uvicorn app.main:app`**; skrip pemeliharaan sekarang
   `python -m scripts.jadikan_akun_kunci`, `python -m scripts.reset_owner_password`, `python -m scripts.pindah_sqlite_ke_postgres`.
5. Alamat aplikasi berubah dari `/dashboard` menjadi `/` (tautan aktivasi akun sudah mengikuti).
   Extension Absen WA tidak perlu dipasang ulang — alamat API-nya sama.

Peta lengkap file lama → modul baru ada di [`docs/MIGRASI-V62-KE-2.0.md`](docs/MIGRASI-V62-KE-2.0.md).

## Proses latar belakang (panel "Proses")

Semua proses panjang berjalan di latar belakang sehingga Anda tidak perlu menunggu:

- **Impor Excel** (karyawan, KPJ BPJS, tautan PKWT/PKHL) dan **impor ZIP PKHL harian**: dialog langsung tertutup setelah
  file dipilih. Unggah dan pratinjau berjalan di server; saat siap, muncul notifikasi dan tombol **Tinjau** di panel
  Proses (pojok kanan bawah). Dari jendela pratinjau, **Terapkan impor** / **Ajukan impor** juga berjalan di latar belakang.
- **Ekspor** Master Data/BPJS/PKWT/PKHL dan **Log Aktivitas**: berkas disusun di server lalu otomatis terunduh;
  tetap bisa diunduh ulang dari panel Proses.
- **Persetujuan** impor ZIP PKHL: penerapan setelah disetujui dipantau di panel Proses.
- **Modul Gateway & SCM**: dialog proses (impor absensi harian, ekspor template, OCR, Absen WA) punya tombol
  **Jalankan di latar belakang**; proses tampil di panel dan dialognya bisa dibuka lagi dari sana untuk melanjutkan.

Proses berjalan di server, jadi tetap berlanjut walau Anda pindah menu atau memuat ulang halaman — panel akan
menemukannya kembali (`GET /api/v1/jobs`). Proses yang masih berjalan bisa dibatalkan dari panel.

Di backend, endpoint yang membalas berkas bisa dijadikan job dengan `start_file_job()` (`app/domains/jobs/service.py`);
ekspor data (`POST /api/v1/export` dengan `"as_job": true`) dan ekspor log (`?as_job=true`) sudah memakainya.

## Modul proyek Gateway & SCM

Kalkulator Gateway dan SCM (± 14 ribu baris, rumusnya diverifikasi terhadap `GW.html` dan `SCM.html`) **tidak ditulis
ulang** agar angka gaji, payroll, dan invoice tidak berubah. Kodenya dipindah ke `frontend/public/legacy/` dan dipasang
oleh komponen React `ProjectModulesLayer` di dalam Shadow DOM, dengan jembatan (`features/projects/legacy/bridge.ts`)
yang menyediakan sesi login, hak akses, toast, dan status simpan dari aplikasi React. Modul tetap hidup saat berpindah
menu, sama seperti sebelumnya. Uji `npm run test:legacy` memastikan hasil hitungnya tetap sama dengan file acuan.

Migrasi modul ini ke komponen React murni bisa dilakukan bertahap per tab (Beranda, Input harian, Rekap, Gaji, Invoice, …)
dengan uji `tests/legacy` sebagai pengaman.
