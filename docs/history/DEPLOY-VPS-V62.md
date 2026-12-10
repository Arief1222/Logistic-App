# Deployment Dokumentasi Shelter ke VPS (OCR lokal)

Paket ini menambahkan deployment Docker dan OCR lokal Tesseract pada backend V40. Dokumen diproses di VPS; tidak dikirim ke OpenAI ketika `DOCUMENT_OCR_PROVIDER=local`.

## Kapasitas yang dituju

- Target awal: 30–100 pengguna web bersamaan.
- VPS 4 GB RAM: cocok untuk uji coba/pemakaian ringan, satu proses OCR pada satu waktu. Pengguna yang mengunggah banyak scan bersamaan akan menunggu.
- VPS 8 GB RAM: lebih disarankan untuk produksi awal, tetap batasi OCR satu proses pada satu waktu.
- Ini bukan hasil load test 100 pengguna. Lakukan uji beban dengan pola penggunaan Shelter yang sebenarnya sebelum produksi.

## Isi paket

- `docker-compose.yml`: backend dan reverse proxy HTTPS Caddy.
- `backend/Dockerfile`: Python 3.11 + Tesseract + bahasa Indonesia dan Inggris.
- `backend/.env.production.example`: contoh konfigurasi rahasia backend.
- OCR foto/PDF scan menggunakan Tesseract lokal; PDF teks diekstrak lebih dahulu; DOCX dibaca dengan python-docx.
- OCR absensi mengembalikan tanggal/jam kandidat dan selalu meminta pemeriksaan manual. Jangan menganggap hasil OCR sebagai absensi terverifikasi.

## Persiapan VPS

Gunakan Ubuntu 22.04/24.04 LTS, minimal 2 vCPU, RAM 8 GB direkomendasikan, dan SSD dengan ruang sesuai volume arsip. Pasang Docker Engine dan Docker Compose plugin dari dokumentasi resmi Docker.

1. Unggah dan ekstrak folder proyek ke VPS.
2. Arahkan DNS `A` domain ke IP VPS. Pastikan port TCP 80 dan 443 terbuka.
3. Dari folder proyek, salin `.env.deploy.example` menjadi `.env`; isi `DOMAIN` dengan domain sebenarnya.
4. Salin `backend/.env.production.example` menjadi `backend/.env`.
5. Ganti `OWNER_SETUP_CODE` dengan nilai acak panjang. Jangan gunakan contoh bawaan. Simpan salinan rahasia dengan aman.
6. Pastikan `DOCUMENT_OCR_PROVIDER=local`, `TESSERACT_LANG=ind+eng`, `DATA_DIR=/app/data`.
7. Jalankan `docker compose up -d --build`.
8. Periksa `docker compose ps` dan `docker compose logs -f shelter-web`.
9. Buka `https://DOMAIN/dashboard`. Buat akun owner pertama sesuai alur pendaftaran dan kode setup aplikasi.
10. Masuk sebagai akun kunci → Pengaturan → Pengguna & Akses: buat cadangan pertama, lalu (bila memindahkan data versi lama) jalankan **Pemindahan data proyek**.

## Data dan backup

Sejak V61 database memakai **PostgreSQL 16** (container `postgres`, volume `shelter_pg`); file upload tetap di volume `shelter_data`. Jangan menghapus kedua volume saat memperbarui container. Kata sandi database diisi di `.env` folder proyek (`POSTGRES_PASSWORD`); backend memakai `DATABASE_URL` yang dibentuk otomatis oleh `docker-compose.yml`. Sejak V57 server membuat cadangan otomatis setiap malam (lihat `BACKUP_*` di `.env`); sejak V58 cadangan bisa dipulihkan dari dashboard. Simpan salinan kedua di luar server (`BACKUP_COPY_DIR` atau `BACKUP_TO_DRIVE`). Uji pemulihan backup secara berkala. Dengan PostgreSQL, jumlah worker uvicorn boleh dinaikkan (`--workers 2` atau lebih di Dockerfile) — pembuatan tabel saat start sudah dikunci agar aman untuk banyak proses.

## Pembaruan dari V60 (SQLite) ke V61 (PostgreSQL)

1. Di V60: Pengaturan → Pengguna & Akses → **Buat cadangan sekarang**, lalu unduh.
2. Tambahkan `POSTGRES_PASSWORD=<acak, huruf & angka>` ke `.env` di folder proyek (lihat `.env.deploy.example`).
3. Ganti folder proyek dengan V61, lalu `docker compose up -d --build`.
4. Pindahkan data lama (file `/app/data/shelter.db` di volume `shelter_data`):
   ```
   docker compose stop shelter-web
   docker compose run --rm shelter-web python pindah_sqlite_ke_postgres.py
   docker compose start shelter-web
   ```
   Laporan menampilkan jumlah baris per tabel, NIK ganda di Master Data, dan NIK yang sudah tercatat di lebih dari satu site.
   File `shelter.db` tidak diubah. Alternatif: pulihkan cadangan `.db.gz`/`.zip` lama dari dashboard (Pulihkan cadangan) — formatnya dikenali.

## Batasan OCR lokal

- OCR tidak memahami konteks setara model AI; klasifikasi dokumen menggunakan aturan kata kunci dan hasil wajib diverifikasi.
- Tulisan tangan, foto buram, miring, gelap, tabel kompleks, dan cap/tanda tangan bisa salah terbaca.
- PDF hasil scan dibatasi hingga lima halaman visual awal pada implementasi ini; teks PDF digital diekstrak sampai batas halaman backend.
- DOCX didukung; format `.doc` lama perlu disimpan ulang sebagai `.docx`.
- Proses OCR dibatasi satu pekerjaan pada satu waktu agar RAM VPS kecil tidak habis. Pengunggahan banyak dokumen sekaligus akan menambah waktu antre.
- `DOCUMENT_OCR_PROVIDER=openai` masih tersedia opsional, tetapi memerlukan API key dan mengirim isi dokumen ke layanan eksternal. Untuk mode privat/gratis jangan aktifkan.
- Endpoint pengenalan timestamp absensi lokal sengaja memberi status perlu review; hasil tidak otomatis dianggap sah.

## Catatan keamanan produksi

- Wajib HTTPS; jangan expose port 8000 ke publik.
- Lindungi file `.env`, kredensial Google Drive, dan backup.
- Aktifkan firewall hanya untuk SSH, HTTP, dan HTTPS; batasi SSH berdasarkan IP jika memungkinkan.
- Terapkan backup off-site terenkripsi dan kebijakan retensi dokumen.
- Perbarui OS dan image Docker secara berkala.
- Cek audit log dan hak akses role sebelum onboarding semua karyawan.
