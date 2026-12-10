# Patch V61 — PostgreSQL + aturan 1 NIK = 1 site + 1 jenis kerja

Dua perubahan besar:

1. **Database pindah ke PostgreSQL.** Data tidak lagi disimpan di `data/shelter.db` (SQLite). Semua fitur, tampilan, dan alur kerja tetap sama.
2. **Satu NIK hanya untuk satu site dan satu jenis kerja (Reguler / PHL / Kernet).**

## Aturan NIK

| Di mana | Aturan | Bila dilanggar |
|---|---|---|
| Master Data | 1 NIK = 1 karyawan, sehingga otomatis 1 site & 1 jenis kerja. Dikunci di database (indeks unik). | Ditolak: *NIK tersebut sudah terdaftar atas nama …* |
| Proyek Gateway & SCM — site | NIK yang baru dimasukkan ke proyek harus sesuai site di Master Data. Bila Master Data belum mengisi site-nya, NIK tidak boleh sudah dipakai di proyek site lain. Proyek lain di site yang sama (mis. GW SUB PAGI & MALAM) boleh. | Penyimpanan ditolak dengan pesan berisi nama, NIK, dan site yang tercatat |
| Proyek Gateway & SCM — jenis kerja | Di satu proyek, satu NIK hanya satu jenis. Pengecualian: **PHL lalu Reguler** (naik status: absensi sebelum tanggal naik tetap di baris PHL). Kernet + jenis lain tidak boleh. | Penyimpanan ditolak |
| Impor absensi harian Gateway | Baris yang melanggar **dilewati** (tidak masuk absensi maupun anggota proyek); baris lain tetap diterapkan. | Daftar baris yang dilewati tampil di hasil impor |

- **Karyawan pindah site:** ubah dulu site-nya di Master Data, lalu masukkan ke proyek site baru.
- **Data lama tidak diubah.** Hanya NIK yang *baru* masuk proyek (atau mendapat jenis kerja baru) yang diperiksa, jadi proyek lama yang sudah terlanjur berisi NIK di dua site tetap bisa disimpan seperti biasa. Laporannya muncul saat pemindahan data (lihat di bawah) dan tercatat di migrasi 9.
- Penolakan memakai kode HTTP **422** (`code: "nik_conflict"`), bukan 409, sehingga modul tidak mengira data diubah pengguna lain dan tidak memuat ulang.
- Data lama dengan NIK ganda di Master Data: indeks unik terpasang otomatis setelah semua digabung (Master Data → NIK ganda), sama seperti sebelumnya.

## Memasang

### Docker (VPS)
1. Buat cadangan di V60 (Pengaturan → Pengguna & Akses → *Buat cadangan sekarang*) dan unduh.
2. Tambahkan ke `.env` di folder proyek: `POSTGRES_PASSWORD=<acak, huruf & angka>`.
3. `docker compose up -d --build` — container `postgres` (PostgreSQL 16, volume `shelter_pg`) ikut berjalan.
4. Pindahkan data lama:
   ```
   docker compose stop shelter-web
   docker compose run --rm shelter-web python pindah_sqlite_ke_postgres.py
   docker compose start shelter-web
   ```

### Windows (START.bat)
1. Instal PostgreSQL 16 untuk Windows, lalu di *SQL Shell (psql)*:
   ```sql
   CREATE USER shelter WITH PASSWORD 'katasandi';
   CREATE DATABASE shelter OWNER shelter;
   ```
2. Tambahkan ke `backend\.env`: `DATABASE_URL=postgresql://shelter:katasandi@localhost:5432/shelter`
3. Jalankan `START.bat` sekali (memasang paket baru `psycopg`, memeriksa koneksi), tutup, lalu jalankan **`PINDAH-KE-POSTGRES.bat`**.
4. Jalankan `START.bat` lagi. Tekan Ctrl+Shift+R sekali di browser.

`START.bat` kini memeriksa koneksi PostgreSQL sebelum menyalakan server dan memberi petunjuk bila belum siap.

## Pemindahan data (`pindah_sqlite_ke_postgres.py`)
- Menyalin **seluruh** isi `shelter.db` dalam satu transaksi (gagal = tidak ada yang berubah). File SQLite tidak diubah/dihapus.
- Menolak jalan bila PostgreSQL sudah berisi karyawan, kecuali dengan `--timpa`.
- Laporan: jumlah baris per tabel, nilai yang disesuaikan tipenya, NIK ganda di Master Data, NIK yang sudah tercatat di proyek lebih dari satu site, NIK dengan lebih dari satu jenis kerja di satu proyek, dan baris lama tanpa pasangan.
- Akun, kata sandi, sesi, log aktivitas (rantai hash tetap valid), proyek GW/SCM, template, dan riwayat ikut pindah.
- **Kunci tamu (foreign key):** SQLite dulu tidak memeriksanya; PostgreSQL memeriksanya. Baris lama tanpa pasangan (mis. dokumen PKHL milik karyawan yang sudah terhapus) **tidak dihapus**; pemeriksaan tetap berlaku untuk data baru.

## Cadangan & pulihkan
- Cadangan kini `shelter-YYYYMMDD-HHMMSS.zip` berisi `manifest.json` + satu file per tabel (snapshot konsisten, aman saat server berjalan). Pengaturan `BACKUP_*` tetap sama.
- **Pulihkan cadangan** di dashboard menerima cadangan V61 **dan** cadangan lama versi SQLite (`.db.gz` / `.zip` berisi `shelter.db`).
- Cadangan pengaman "sebelum pemulihan" tidak lagi bisa menimpa file yang sedang dipulihkan (nama file dijamin unik).

## Konfigurasi `.env` baru
| Variabel | Keterangan |
|---|---|
| `DATABASE_URL` | Wajib. `postgresql://PENGGUNA:KATASANDI@HOST:5432/DATABASE`. Di Docker diisi otomatis. |
| `DB_SCHEMA` | Opsional, bawaan `public`. |
| `DB_POOL_MAX` | Opsional, koneksi maksimal per proses server (bawaan 20). |

## Berkas baru / berubah
Baru: `backend/dbcompat.py` (lapisan PostgreSQL), `backend/pg_backup.py` (cadangan, pulihkan, baca SQLite lama), `backend/pindah_sqlite_ke_postgres.py`, `backend/PINDAH-KE-POSTGRES.bat`, uji `tests/test_v61_postgres_nik.py`.
Berubah: `project_store.py` (aturan NIK, kolom `"end"`, urutan proyek `ord`), `migrations.py` (migrasi 9), `main.py` (kunci saat start), bagian `01`, `02` (pemicu log aktivitas versi PostgreSQL, kunci rantai hash), `03` (respons 422), `05`, `09` (cadangan), `13`, `14` (pulihkan, SCM), `19` (impor harian), `20`, `assets/v59-template.js` (daftar baris dilewati), `docker-compose.yml`, `requirements.txt`, `.env*.example`, `START.bat`, `tests/conftest.py` dan uji yang membuka database langsung.

## Uji
Butuh server PostgreSQL. Setiap tes memakai schema sementara sendiri:
```
cd backend
set TEST_DATABASE_URL=postgresql://postgres:katasandi@localhost:5432/shelter_test
python -m pytest -q tests
node --test tests/js/*.test.js
```
Hasil di lingkungan pengembangan (PostgreSQL 16.15): **171 lulus, 3 dilewati** (uji baca Tesseract), uji JS **27 lulus**.
Diuji juga ujung-ke-ujung: database SQLite dibuat dengan aplikasi V60 → dipindahkan → server V61 (2 worker) dibuka: login lama, Master Data, proyek GW/SCM, rantai log aktivitas, aturan NIK, dan cadangan berfungsi.

## Batasan
- Server tidak bisa lagi berjalan tanpa PostgreSQL (tidak ada mode SQLite).
- Aturan jenis kerja hanya diperiksa **di dalam satu proyek**. Antarproyek di site yang sama tidak diperiksa, agar riwayat naik PHL→Reguler lintas proyek (mis. PHL di GW SUB PAGI lalu Reguler di GW SUB MALAM) tetap bisa.
- Proyek SCM memakai nama proyek sebagai site; nama proyek harus sama dengan nama folder site di Master Data agar pemeriksaan site tepat.
