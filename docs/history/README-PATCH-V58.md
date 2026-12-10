# Patch V58 — Modul disatukan, Dokumentasi Shelter dihapus, Ringkasan & tampilan baru

## ⚠ Sebelum memperbarui

1. **Buat dan unduh cadangan** di versi lama (Pengaturan → Pengguna & Akses → *Buat cadangan sekarang* → *Unduh*).
   Saat V58 pertama kali dijalankan, data Dokumentasi Shelter (pesan WhatsApp, lampiran foto, absensi Shelter, hasil OCR
   dokumen) **dihapus permanen**, sesuai pilihan. Dokumen PKWT/PKHL tidak tersentuh.
2. Biarkan `MODULE_KEY_SECRET` di `.env` seperti sebelumnya: nilainya dipakai sekali untuk membuka data SCM lama.
3. Setelah server berjalan: masuk sebagai akun kunci → **Pengaturan → Pengguna & Akses → Pemindahan data proyek** →
   **Pratinjau** (tidak mengubah apa pun) → **Terapkan**. Server membuat cadangan otomatis tepat sebelum menerapkan.
   Sebelum langkah ini selesai, modul SCM belum bisa menyimpan.
4. Chrome Extension boleh dicopot. `API_TOKEN` tidak dipakai lagi (token lama otomatis ditolak).

## A. Penyatuan modul
| | Sebelum | V58 |
|---|---|---|
| A1 | GW & SCM dibuka di dalam bingkai (iframe), data satu berkas besar | Menu **Proyek** (GW SEA / GW SUB · SCM) dipasang langsung di halaman (Shadow DOM, tab & rumus tetap seperti modul asal). Data disimpan **per baris**: `projects`, `proj_members`, `proj_days`, `proj_docs`. |
| A2 | Nama, NIK, HP, rekening disimpan sendiri di tiap modul | **Master Data jadi sumber identitas & rekening.** Saat modul dibuka, isian identitas diambil dari Master Data (bila terisi); perubahan di modul tetap dikirim ke Master Data lewat sinkron (mengikuti aturan persetujuan). |
| A6 | — | **Pemindahan data lama** dengan pratinjau: jumlah karyawan, catatan absensi, dan hari hadir per proyek; setiap dokumen dibaca ulang dan dibandingkan. Bila ada selisih, pemindahan diblokir. |
| A7 | SCM dienkripsi di browser | **Enkripsi SCM dihapus.** Data lama dibuka sekali oleh server saat pemindahan; gambar absensi SCM di server juga dibuka. |

Batas site sekarang berlaku **di server** untuk SCM: akun ber-site hanya menerima proyek site-nya dan tidak bisa
menghapus/menimpa proyek site lain. Revisi data dicek, jadi perubahan dari dua perangkat tidak saling menimpa diam-diam.

## B. Fungsi
- **B1** Kartu Ringkasan yang butuh Dokumentasi Shelter dihapus (absensi per keterangan, dokumen masuk, KPI absensi WhatsApp).
- **B5** Baca absensi dari foto (SCM): nama yang cocok langsung masuk; nama **tidak cocok** atau **hanya mirip** masuk antrean
  **Perlu dicek** di tab Absensi — pilih orangnya (kandidat mirip sudah dipilihkan) lalu *Terapkan*, atau *Tambah sebagai karyawan baru*, atau *Abaikan*.
- **B6** Karyawan **Resign/Blacklist** di Master Data: di GW otomatis tidak aktif (tidak ikut bulan berikutnya); di SCM tidak
  diikutkan saat membuat proyek periode baru (termasuk yang tercatat RESIGN di periode sebelumnya). Rinciannya dicatat di Catatan aktivitas.
- **B11** **Excel dibaca dan dibuat di server.** Pustaka Excel di browser dihapus (SheetJS 424 KB di SCM, ExcelJS dari CDN di GW).
  Isi & format unduhan tetap dari modul (rumus antar-sheet tetap ada, nilai hasilnya ikut tersimpan sehingga file langsung
  terbaca di pratinjau HP dan bisa diimpor balik tanpa dibuka di Excel dulu); impor `.xlsx`/`.csv` dibaca server.
  Bonus: tombol unduh Excel di GW kini berfungsi di dashboard.
- **B12** **Pencarian global Ctrl+K** (atau tombol *Cari* di header): karyawan (nama, NIK lengkap), proyek, nomor PKWT/PKHL, invoice, dan menu — sesuai hak akses & site.
- **B13** **Isi ringkasan harian dipilih per pengguna** (Profil & Akun): kontrak, BPJS, proyek, invoice, kelengkapan data,
  persetujuan, sistem, atau *hanya yang mendesak*.
- **B14** **Pulihkan cadangan dari dashboard** (Pengguna & Akses → Cadangan → *Pulihkan*): ketik ulang nama file; database
  saat ini dicadangkan dulu sehingga pemulihan bisa dibatalkan.
- **B15** Chrome Extension & endpoint WhatsApp dihapus.

## C. Tampilan
- **C1** Satu gaya: modul memakai token warna, huruf, tombol yang sama dengan dashboard; tema mengikuti dashboard.
- **C2** Sidebar: **Menu utama** (Ringkasan, Peringatan) · **Karyawan** (Master Data, BPJS, PKWT, PKHL) · **Proyek** (GW SEA / GW SUB, SCM) · **Pengaturan**.
  Menu *Laporan* dan *Invoice & Piutang* dihapus dari sidebar; nomor invoice, status bayar, dan PDF tetap di tab Invoice tiap proyek.
- **C3** Tabel absensi SCM: kolom nama & judul tetap terlihat, **isi dengan keyboard** (klik satu kotak → H/S/I/A/Delete, panah untuk pindah, Enter untuk pilihan lengkap), warna latar per status.
- **C4** Tampilan HP/tablet: header ringkas (ikon profil tetap ada), tab modul bisa digeser, tabel bisa digulir ke samping.
- **C5** Ringkasan disusun ulang: **Tagihan & Upah bulan ini, Karyawan aktif, Hadir hari ini, Peringatan mendesak** di atas, lalu Perlu perhatian & komposisi karyawan.
- **C6** "Ganti password" dan "Keluar" pindah ke **menu profil** (klik nama di kanan atas).
- **C7** Mode gelap berlaku sama di modul GW & SCM.
- **C8** Indikator **Tersimpan / Menyimpan… / Gagal menyimpan** yang sama untuk semua halaman & modul; pesan kesalahan menyebut langkah berikutnya (akses, konflik, koneksi, server).
- **C9** Grafik tren: nilai Reguler/PHL/total muncul saat kursor diarahkan.
- **Tren kehadiran baru** di Ringkasan: dari absensi proyek GW & SCM, per hari (30 hari) atau per bulan (12 bulan), filter Semua/Reguler/PHL dan site, plus kehadiran per site.

## D. Teknis
- **D1** Backend dipecah per bagian: `backend/sections/01_dasar.py` … `14_proyek_per_baris.py` (dimuat berurutan oleh `main.py`).
  Fungsi Peringatan tidak lagi dibungkus berlapis per versi (satu `build_alerts` dengan langkah-langkah yang jelas).
- **D2** **Migrasi bernomor & tercatat** (`backend/migrations.py`, tabel `schema_migrations`): 001 hapus Dokumentasi Shelter, 002 tabel proyek per baris, 003 isi ringkasan harian.
- **D3** Skrip dashboard jadi **satu berkas** `assets/app.js` (dulu 9 lapisan v46…v57 + skrip di dalam halaman). Halaman dashboard dikirim dengan
  **Content-Security-Policy ketat** (`script-src 'self'`, tanpa skrip inline), `X-Frame-Options: DENY`.
- **D4** Modul tidak lagi membaca token login: permintaan dari modul diberi sesi oleh dashboard; `sessionStorage` token disembunyikan dari modul.

## Endpoint baru
`GET/PUT /api/v1/projects/scm/state` · `GET /api/v1/admin/project-migration` · `POST …/preview` · `POST …/apply` ·
`GET /api/v1/admin/migrations` · `POST /api/v1/admin/backups/{nama}/restore` · `GET /api/v1/overview/attendance-trend` ·
`POST /api/v1/xlsx/read` · `POST /api/v1/xlsx/build` · `GET /api/v1/search` · `POST /api/v1/shelter/module-names-status`.
Dihapus: semua endpoint WhatsApp/lampiran/absensi Shelter/OCR dokumen, `/api/v1/shelter/module-key/*`, `/vendor/exceljs.min.js`.

## Catatan & batasan
- Rumus gaji/invoice GW dan SCM **tidak diubah** (A3/A4 tidak dipilih). Tab di dalam modul tetap seperti asal.
- Identitas dari Master Data hanya mengisi kolom yang **terisi** di Master Data; kolom kosong di Master Data tidak mengosongkan isian modul.
- Perubahan rekening di modul yang butuh persetujuan baru terlihat di modul setelah disetujui (Master Data adalah sumbernya).
- File `.xls` (Excel 97-2003) tidak bisa dibaca server — simpan sebagai `.xlsx`.
- Antrean *Perlu dicek* berlaku untuk baca foto di SCM. GW memakai input teks harian yang sudah punya langkah pemeriksaan sendiri.
- Tampilan HP untuk tabel absensi besar tetap paling nyaman di tablet/laptop; di HP tabel digulir ke samping.
