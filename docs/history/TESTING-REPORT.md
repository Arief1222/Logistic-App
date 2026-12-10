# Testing Report — Dokumentasi Shelter V47

Tanggal uji: 30 November 2026. Semua hasil di bawah **benar-benar dijalankan** terhadap backend asli
V47 (`uvicorn main:app`) memakai **database uji baru di folder sementara**. Data produksi tidak disentuh.
Yang tidak diuji ditulis terang di bagian akhir.

## Lingkungan

- Data uji awal: 1 akun Relation Officer (akun kunci), 12 karyawan di 4 site, 6 pesan WhatsApp berfoto
  yang diimpor lewat endpoint extension `/whatsapp/import`.
- Foto uji stempel GPS dibuat dengan teks "Lat -7.329471° Long 112.768088° · 29/11/2026 22:04 GMT +07:00"
  dan satu foto tanpa koordinat ("30/11/2026 06:01").
- Browser: Chrome headless (Playwright). OCR lokal: Tesseract.

## A. Uji API (skrip Python)

| Rangkaian | Hasil | Isi |
|---|---|---|
| Akun & hak akses (`t_auth`) | 24/24 lulus | Matriks Lihat/Edit, hanya akun kunci untuk urusan akun, sembunyikan/pulihkan/hapus permanen, buka kunci, akun yang hanya Lihat ditolak mengubah data |
| Master Data (`t_md`) | 18/18 lulus | Status Aktif/Resign/Blacklist, Blacklist wajib alasan, NIK Blacklist ditahan + persetujuan, PKHL tautan/PDF, urutan Reguler→PHL, pencocokan NIK lalu nama |
| Dokumentasi Shelter (`t_ds`) | 12/12 lulus | OCR tanggal/jam/koordinat foto GPS, foto tanpa koordinat ditandai, Pulang 30/11 06:01 tercatat 29/11 (ikut Masuk 22:04), Pulang tanpa Masuk ditandai, Pulang > 20 jam tidak dipasangkan, filter keterangan & "perlu dicek", Excel per keterangan berisi kolom Lintang/Bujur/Aturan tanggal |

Uji unit parser stempel (6 format): Lat/Long berlabel, derajat-menit-detik S/E, "Nov 29, 2026 7:55 PM",
desimal LS/BT, tanpa koordinat, dan tanpa stempel. Semuanya sesuai harapan; offset "GMT +07:00" tidak
terbaca sebagai jam.

## B. Uji antarmuka (Playwright)

| Rangkaian | Hasil | Isi |
|---|---|---|
| Akun kunci (`ui_auth`) | 8/8 lulus | Panel Hak akses bisa diubah, dialog hapus 2 pilihan, akun tersembunyi |
| RO biasa (`ui_auth_ro`) | 3/3 lulus | Form tambah akun & tombol akun tersembunyi, matriks hanya baca |
| Master Data (`ui_md`) | 14/14 lulus | Kolom tabel, tersamar + Tampilkan, filter PHL, ubah status Blacklist, dialog data ditahan, persetujuan, PKHL tautan |
| Dokumentasi Shelter (`ui_ds`) | 12/13 lulus | Lihat catatan 1 |
| GW SEA / GW SUB (`ui_gw`) | 16/16 lulus | Satu scroll; tambah GW (satu shift) lalu ubah ke per shift; arsip otomatis Oktober; buka arsip wajib keterangan + tercatat di log; Ambil dari Dokumentasi Shelter (Baru / belum ada di karyawan), Terapkan, Batalkan, tercatat di log; GW baru jadi pilihan keterangan |
| SCM PROJECT (`ui_scm` + pemeriksaan tambahan) | 16/16 lulus | Satu scroll; Edit proyek (ubah nama); Ambil dari Dokumentasi Shelter, Terapkan H, Batalkan; arsip terkunci sampai diberi keterangan; penanda "(arsip)"; kartu site tetap bisa dibuka saat arsip terkunci |
| Ringkasan (`ui_ov`) | 7/7 lulus | Absensi per keterangan, kelengkapan Master Data, proyek GW & SCM terkirim dari modul, upah/tagihan, dokumen per jenis, ringkasan modul tanpa nama/NIK |

**Catatan 1:** satu harapan di skrip lama (`ui_ds`) mengira saran keterangan = "GW SEA". Di data uji baru,
site karyawan sudah dipindah ke "Leno" oleh uji Master Data, jadi sistem menyarankan "GW SUB" dari nama
grup WhatsApp ("Absen GW SUB"). Perilaku ini benar; harapan skripnya yang sudah tidak cocok dengan data.

## C. Regresi rangkaian V46 (45 skenario)

40 lulus, 5 tidak lulus. Kelimanya muncul karena perubahan V47 yang memang disengaja atau karena data
uji, bukan kerusakan:

| Skenario V46 | Sebab |
|---|---|
| Master Data: tabel 7 kolom | Kolom sekarang mengikuti brief V47 (Nama, NIK KTP, Posisi, No HP, Rekening, PKHL, BPJS, Status) |
| Master Data: menu aksi → nonaktifkan | Diganti "Ubah status" (Aktif/Resign/Blacklist); tidak ada lagi nonaktif/hapus permanen |
| Recruitment: menu sesuai hak akses | Uji akun V47 sebelumnya memberi Recruitment akses Lihat ke Dokumentasi Shelter lewat matriks |
| Modul SCM: proyek terbuka + ubah data | Proyek yang dibuat skrip lama periodenya Oktober, jadi otomatis jadi arsip dan terkunci sampai diberi keterangan |
| Ringkasan: grafik tren harian | Database uji baru belum punya absensi 14 hari terakhir, jadi grafiknya tanpa batang. Pemeriksaan terpisah memastikan grafik SVG tetap tampil |

## D. Perbaikan yang ditemukan saat uji

- Sinkron Master Data dari modul GW error 500 bila ada nama sama dengan NIK berbeda (efek pencocokan
  "nama saja"). Sekarang data itu ditahan sebagai konflik untuk diperiksa.
- Kesalahan sintaks pada label tombol ekspor sempat menghentikan skrip dashboard. Sudah diperbaiki dan
  diuji ulang.
- Kunci arsip SCM sempat ikut mengunci tombol "Buka" kartu site (navigasi). Sekarang dikecualikan.

## E. Tidak diuji / keterbatasan

- Foto GPS asli dari aplikasi kamera pengguna belum dicoba. Pengujian memakai foto buatan dengan format
  stempel umum. Bila format stempel di lapangan berbeda, data tetap tersimpan dengan tanda "perlu dicek".
- Pembacaan foto lewat Claude/OpenAI (mode AI) tidak diuji karena tidak ada API key di lingkungan uji.
  Koordinat dibaca dari teks OCR lokal.
- Upah & tagihan GW di Ringkasan adalah hari hadir × upah/tarif (sebelum lembur, denda, dan penyesuaian),
  dikirim saat proyek dibuka. Angka final tetap di tab Gaji/Invoice modul.
- Chrome Extension tidak diubah dan tidak diuji ulang di WhatsApp Web asli.
- `/vendor/exceljs.min.js` tetap opsional (404 bila tidak diletakkan; modul memakai CDN), sama seperti V45/V46.

---

# Testing Report — V54 (3 Desember 2026)

Semua uji dijalankan terhadap backend V54 dengan database sementara. Tidak ada data produksi yang disentuh.

## Uji API otomatis — `backend/tests` (31/31 lulus)
Dapat diulang: `cd backend && python -m pytest -q tests`.

| File | Isi |
|---|---|
| `test_v54_security.py` (6) | Token extension hanya WhatsApp (endpoint lain 403 + tercatat); `/docs`/`openapi.json` mati; `/bpjs/phones` dihapus; masking di server untuk daftar & detail; reveal butuh izin & tercatat; pencarian tidak bisa menebak NIK sebagian; nilai samaran tidak menimpa data asli; ekspor penuh butuh "Data penting: Edit" + persetujuan orang kedua + unduhan hanya oleh pengaju; impor KPJ & Blacklist mengikuti matriks |
| `test_v54_master_data.py` (12) | NIK unik (API + indeks database); nama sama boleh; ganti NIK/rekening menunggu persetujuan + riwayat sebelum→sesudah; Blacklist izinkan sekali / cabut; konflik sinkron tersimpan + log; impor Excel pratinjau lalu simpan; gabung data ganda; BPJS menu sendiri, validasi 11 digit, KPJ ganda ditolak, pratinjau impor + persetujuan + riwayat nomor lama; pengingat BPJS; kontrak PKWT berganda, PDF, peringatan, kompensasi, hapus & pulihkan, konfirmasi ubah posisi, daftar tidak sesuai posisi & belum ditentukan; impor PKWT dengan tanggal; PKHL satu aturan, masa berlaku, pulihkan, unduhan tercatat, aturan 21 hari; batas site per pengguna |
| `test_v54_accounts_audit.py` (13) | Tautan aktivasi (sekali pakai, password lama mati saat reset); sesi & keluarkan perangkat; riwayat login; ubah profil sendiri; 2FA TOTP (kode tidak bisa dipakai ulang) + kode pemulihan + reset mandiri; sesi tidak aktif berakhir; batas login gagal per IP; peran tambahan + akses khusus + menu Log terpisah; perubahan hak akses butuh RO lain; persetujuan pendaftaran oleh RO non-kunci (tanpa memberi peran RO), notifikasi, kedaluwarsa, filter; batalkan pengajuan & pengaturan persetujuan; akun kunci cadangan; log: filter server, halaman, ekspor xlsx/csv, verifikasi rantai, pemicu anti-ubah/hapus, deteksi pemalsuan; log data modul (digabung 10 menit) & akses ditolak; arsip log; Ringkasan per akses, PKWT/PKHL dibanding Reguler/PHL, perlu perhatian, angka uang tersembunyi, tren, Excel, filter site |

Uji migrasi: database dibuat dengan backend V53 (termasuk NIK ganda dan tautan PKWT lama), lalu dibuka V54:
log lama mendapat rantai hash dan lolos verifikasi; tautan PKWT pindah ke kontrak; indeks unik NIK menunggu
lalu aktif otomatis setelah data ganda digabung; level Log Aktivitas mengikuti level lama menu Pengguna.

## Uji tampilan (Playwright, Chromium)
Alur: buat akun kunci → Ringkasan → Master Data (samaran, Tampilkan, edit, riwayat, data ganda) → PKWT (tambah
kontrak, peringatan, Pengecekan) → PKHL → BPJS (validasi KPJ) → buat akun (tautan aktivasi) → akses & site →
Hak Akses → Profil (2FA) → Log (periksa keutuhan) → aktivasi akun Personalia di peramban lain (hanya melihat site
GW SEA) → RO kedua menyetujui ganti NIK → notifikasi ke pengaju. Semua lulus tanpa error JavaScript.
Tangkapan layar: `docs/screenshot-v54/`.

## Tidak diuji
- Pengiriman email SMTP sungguhan; aplikasi authenticator di ponsel (diuji dengan kode TOTP yang dihitung RFC 6238).
- Lingkungan uji ini tidak memiliki paket `fastapi`; uji berjalan dengan pengganti ringan berbasis Starlette
  (tidak ikut dikirim). Jalankan ulang `pytest` di komputer Anda setelah `pip install -r requirements.txt`.

## V55 — Baca masa berlaku dari dokumen
- `pytest tests` → 37 lolos (6 baru di `test_v55_contract_reader.py`: pola tanggal, cadangan nama file, tautan Drive,
  endpoint baca PDF/tautan, masking & hak akses, impor dengan `read_links`, isi tanggal dokumen lama).
- Kontrak asli format SIG (7 halaman, PDF teks): nomor, 15-07-2026 s.d. 15-07-2027, NIK, nama, posisi terbaca tanpa peringatan.
- Versi scan dari kontrak yang sama (gambar 110 dpi, sedikit miring) → OCR Tesseract membaca hasil yang sama (±3 detik).
- Uji UI Playwright: baca PDF di form PKWT → simpan; isi tanggal PKHL lama dari dokumen → peringatan berubah; tanpa error JS.
  Uji UI V54 tetap lolos.

## V56
- `pytest tests` → 44 lolos (baru: tautan varian Drive melengkapi kontrak, status gagal baca tersimpan, rapikan ganda,
  baca/ubah per dokumen PKHL, halaman Peringatan + cakupan site, verifikasi password dengan batas percobaan, menu Shelter tersembunyi).
- Uji UI: V54 (alur lama) · V55 (baca PDF, isi tanggal lama) · V56 (Peringatan, tabel PKWT 1366 px, Ubah per kontrak) ·
  GW (buat proyek, isi absen, semua tab; tidak ada lagi 409 employee-sites) · SCM (buat proyek, semua tab, Kunci → password salah/benar).

## V57
- `pytest tests` → 52 lolos (baru: cadangan & pemulihan daftar, ringkasan harian, buat kontrak dari templat + nomor
  otomatis, keputusan perpanjangan, tautan OneDrive/SharePoint, registri invoice + status + telat bayar, peringatan modul,
  gambar SCM di server, laporan per site per bulan, karyawan aktif/masuk/keluar, cocokkan rekening + izin, riwayat penempatan).
  Uji V54/V56 lama yang memeriksa aturan 21 hari dan verifikasi password dihapus karena fiturnya dihapus.
- Uji UI (Chrome headless, tanpa error JS): ringkasan harian & cadangan · templat kontrak & keputusan · SCM/GW slip gaji,
  file bank, invoice, halaman Invoice & Piutang · Laporan (grafik + tabel) · cocokkan rekening SCM (rekening terisi dari
  Master Data) & GW · riwayat penempatan BYD → Leno · uji UI V55/V56 lama.
- Tidak diuji langsung: SMTP & WhatsApp Cloud API sungguhan, file bank di internet banking, unduh OneDrive/SharePoint asli.

## V58
- `pytest tests` → 59 lolos. Baru: migrasi bernomor menghapus tabel & lampiran Shelter (PKHL/PKWT tetap), token extension
  lama ditolak; pemindahan data GW (dokumen JSON) dan SCM (brankas terenkripsi asli) → pratinjau tanpa perubahan, terapkan,
  baca ulang identik, identitas & rekening dari Master Data, gambar SCM dibuka; simpan SCM per baris + revisi/konflik;
  batas site SCM di server (tidak bisa menghapus/menambah proyek site lain); tren kehadiran; Resign/Blacklist (GW off,
  SCM tanda + daftar nama); pencarian global per akses & site; isi ringkasan harian per topik; pulihkan cadangan
  (konfirmasi, cadangan pengaman, data kembali); baca & buat Excel di server (SheetJS & ExcelJS-lite).
  Uji lama yang memeriksa token extension, aturan menu Shelter, dan tren absensi Shelter disesuaikan karena fiturnya dihapus.
- Uji UI (Chrome headless, tanpa error JS): Ringkasan baru (KPI, tren + tooltip, kehadiran per site); modul SCM & GW
  terpasang tanpa iframe (buat proyek, semua tab, slip gaji, cocokkan rekening, data tetap ada setelah muat ulang);
  unduh Excel SCM (5 sheet) & GW (3 file) dibuat server dan terbuka di openpyxl/LibreOffice; antrean Perlu dicek
  (nama baru → karyawan baru, nama mirip → kandidat terpilih → terapkan) dengan AI ditiru; isi absensi dengan keyboard;
  mode gelap modul; tampilan HP 390 px; menu profil & ganti password; Pengguna & Akses (cadangan, pulihkan, pemindahan data);
  pencarian Ctrl+K → buka detail karyawan; topik ringkasan harian; pemindahan data lewat dashboard dari brankas SCM
  terenkripsi asli (sebelum dipindahkan: data lama tampil baca-saja; pratinjau → terapkan → modul menyimpan normal).
- Tidak diuji langsung: AI Claude sungguhan (ditiru), pemindahan dengan salinan database produksi Anda (diuji dengan data
  buatan berbentuk sama), SMTP/WhatsApp sungguhan, cetak dari browser.
