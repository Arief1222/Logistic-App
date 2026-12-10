# Patch V60 — Absen OCR (Tesseract) di tab SCM dan Gateway

Fitur dari proyek **SCM-WA-Attendance** (`absensi-ocr`) dimasukkan ke dashboard sebagai tab baru **Absen OCR**
di modul **SCM** (setelah *Absensi*) dan **Gateway** (grup *Operasional*, setelah *Rekap absen*).
Aplikasi Go + Next.js aslinya **tidak dipakai lagi**: mesin OCR ditulis ulang dalam Python (Pillow + program `tesseract`),
datanya memakai database dashboard, dan tampilannya mengikuti modul. Folder `wa-attendance/` di zip sumber kosong, jadi tidak ada yang dipindahkan darinya.

## Sebelum memperbarui
1. Buat dan unduh cadangan (Pengaturan → Pengguna & Akses → *Buat cadangan sekarang*).
2. Ganti folder `backend`, lalu jalankan seperti biasa. **Migrasi 8** berjalan otomatis (tabel `absen_ocr_images`, `absen_ocr_aliases`).
   Tidak ada paket Python baru. Tekan Ctrl+Shift+R sekali di browser.
3. Pastikan program **Tesseract** terpasang (Windows: installer UB Mannheim, lalu tambahkan ke PATH atau isi `TESSERACT_CMD`;
   Docker sudah menyertakannya). Cek di tab Absen OCR: bila belum terpasang, muncul pesan merah.
4. `.env` (opsional): `ABSENSI_OCR_LANG` (bawaan `eng`), `ABSENSI_OCR_RETENTION_DAYS` (bawaan `90`), `TESSERACT_CMD`.

## Cara memakai
1. Buka proyek, pilih tab **Absen OCR**, unggah screenshot form absensi (PNG/JPEG, maks. 8 per klik, 8 MB per gambar).
2. **Baca dengan OCR** (progres tahap X/N). Hanya gambar *belum dibaca* yang diproses.
3. Periksa di layar dua panel (gambar kiri, tabel kanan). Baris **kuning** perlu dicek (arahkan kursor untuk alasannya).
   Semua sel bisa diedit; kolom *Karyawan* memilih orang di proyek.
4. **✓ Terapkan ke absensi, lanjut** menulis ke absensi modul lalu pindah ke gambar berikutnya.
   Ejaan nama yang Anda tautkan disimpan sebagai **alias** (per modul & site) sehingga gambar berikutnya langsung cocok.

Form harus bertabel **9 kolom**: No, Nama, Clock-in, Clock-out, Sakit, Izin, Alpha, Keterlambatan, Keterangan. Judul dan baris tanggal boleh berbeda.
Centang dibaca dari jumlah piksel tinta (bukan OCR); nama, keterlambatan, keterangan, dan tanggal header dibaca dengan Tesseract.

## Cara hasil ditulis
| | SCM | Gateway |
|---|---|---|
| Status | H/S/I/A per hari pada karyawan proyek | H = entri harian; I/A = koreksi status. **Sakit dicatat sebagai I (Izin)** |
| Telat / keterangan | menit telat dan keterangan hari itu ikut tersimpan | tidak dipakai |
| Tanggal | harus di dalam periode proyek | harus di bulan proyek yang terbuka |
| Nama tak cocok | **dilewati**, kecuali dipilih *+ Karyawan baru* (sesuai aturan V58: tidak otomatis jadi karyawan baru) | dilewati (hanya anggota proyek) |
| Undo | Ctrl+Z membatalkan penulisan | — |
Entri yang sudah ada di Gateway (mis. dari mesin absen) tidak diubah jam-nya. Tanda "ragu" (oranye) SCM dihapus untuk sel yang sudah Anda periksa.

## Keamanan & privasi
- Hak akses: SCM = menu SCM, Gateway = menu Gateway (Lihat untuk membuka, Edit untuk unggah/baca/terapkan/hapus); batas site per akun berlaku.
- Gambar disimpan dengan nama acak, isi file diperiksa (bukan sekadar ekstensi), hash sama di proyek yang sama dilewati.
- Gambar + hasil dihapus otomatis setelah `ABSENSI_OCR_RETENTION_DAYS` hari. Log aktivitas hanya mencatat jumlah (bukan nama): `absen_ocr_uploaded/read/confirmed/deleted/purged`.
- Pembacaan dibatasi 2 gambar bersamaan (Tesseract memakai CPU).

## Berkas baru / berubah
Baru: `absensi_ocr.py` (mesin), `absensi_ocr_store.py` (penyimpanan), `sections/21_absensi_ocr.py` (endpoint `/api/v1/absensi-ocr/*`),
`assets/v60-ocr.js` (komponen bersama), uji `tests/test_v60_absensi_ocr.py`, `tests/test_v60_absensi_ocr_api.py`, `tests/js/ocr_adapter.test.js`, `tests/v60_ocr_fixture.py`.
Berubah: `migrations.py` (migrasi 8), `modules/scm/module.js` & `modules/gw/module.js` (tab + adaptor), `dashboard.html` (muat skrip), `dashboard.py` (versi V60), `.env.example`.

## Batasan
- Cocok untuk **screenshot/export bersih**; foto kertas miring/gelap belum diproses ulang (deskew).
- Form dengan jumlah/urutan kolom lain perlu menyesuaikan konstanta kolom di `absensi_ocr.py`.
- Lembur/jam PHL dari kolom Keterangan dibaca dan disimpan di hasil OCR, tetapi **belum** dituliskan ke kolom lembur modul.
- Belum ada "kirim otomatis ke site yang cocok" (gambar campuran banyak site): satu gambar = satu proyek.
- Hasil uji pada gambar sintetis; kalibrasi pada screenshot asli Anda mungkin perlu (`DARK_THRESHOLD`, `check_min_ink` di `absensi_ocr.py`).

## Uji
`cd backend && python -m pytest -q tests` dan `node --test tests/js/*.test.js` (butuh Tesseract untuk uji baca; dilewati bila tidak ada).
