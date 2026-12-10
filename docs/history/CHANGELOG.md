# Changelog V29–V62

## V62 — Absen WA: extension Chrome untuk WhatsApp Web
Extension dari proyek wa-attendance (disesuaikan) mengirim foto absen & pesan dari satu grup WhatsApp ke dashboard
(`/api/v1/absen-wa/*`, kunci extension per site). Server membaca stempel waktu kamera di foto (Tesseract), lalu tab baru
**Absen WA** di SCM & Gateway mengusulkan karyawan (NIK di caption → alias → nama persis → kandidat mirip), tanggal, dan jam
masuk; admin memeriksa lalu memasukkan ke absensi modul (SCM: H; Gateway: entri harian + jam). Migrasi 10. Rincian: `README-PATCH-V62.md`.

## V61 — PostgreSQL + aturan 1 NIK = 1 site + 1 jenis kerja
Database pindah dari SQLite (`data/shelter.db`) ke **PostgreSQL 16** (`DATABASE_URL`). Lapisan `dbcompat.py` menjaga pola kode lama
(`with db() as conn`), pool koneksi, aman untuk banyak worker. Cadangan/pulihkan ditulis ulang untuk PostgreSQL (tetap bisa memulihkan
cadangan SQLite lama). Skrip `pindah_sqlite_ke_postgres.py` / `PINDAH-KE-POSTGRES.bat` memindahkan data lama dengan laporan.
**Aturan NIK:** Master Data 1 NIK = 1 karyawan (indeks unik wajib); di proyek GW & SCM NIK baru ditolak bila terdaftar di site lain
(Master Data = acuan site) atau bila di satu proyek punya lebih dari satu jenis kerja (kecuali PHL→Reguler). Impor absensi harian
melewati baris yang melanggar dan melaporkannya. Migrasi 9. Rincian: `README-PATCH-V61.md`.

## V60 — Absen OCR (Tesseract) di tab SCM dan Gateway
Tab baru **Absen OCR** di SCM dan Gateway: unggah screenshot form absensi, baca dengan Tesseract lokal (progres X/N), periksa di layar
dua panel, lalu terapkan ke absensi modul. Dibawa dari proyek SCM-WA-Attendance (Go + Next.js → Python + komponen modul).
Centang dibaca dari piksel tinta, nama dicocokkan ke karyawan proyek (alias dipelajari), baris janggal ditandai kuning.
Migrasi 8, endpoint `/api/v1/absensi-ocr/*`, hapus otomatis 90 hari, audit tanpa nama. Rincian: `README-PATCH-V60.md`.

## V59 — Import ZIP PKHL harian, Template Ekspor Absensi, Gateway = GW.html, nama "Gateway", progres X/N
**PKHL:** impor ZIP harian (folder per NIK: kontrak, surat pernyataan, perjanjian bersama, KTP, foto masuk) dengan pratinjau,
validasi silang NIK, karyawan baru otomatis masuk Master Data lewat persetujuan, pilih site saat impor, lampiran bisa dibuka,
pembersihan otomatis 6 bulan (Master Data & KTP terbaru tetap), pengamanan ZIP (zip slip, zip bomb, ekstensi palsu).
**Template Ekspor:** template absensi bisa dibuat/diubah dari dashboard (formulir + pratinjau mirip Excel + riwayat versi +
default per Gateway/proyek SCM); bawaan "Bawaan V58" identik dengan ekspor lama; preset "Gateway Madiun" & "Gateway Malang"
(kesalahan file manual diperbaiki, tanpa XLOOKUP); padanan nama; impor absensi harian (mesin absen & PHL shift A/B, Jam Out →
lembur); renderer juga untuk SCM; izin baru *Template Ekspor*.
**Gateway:** seluruh perhitungan & Excel GW.html dipindahkan (Reguler, PHL event + memo peakseason manual/otomatis, Kernet
PPh 21 TER, penutup invoice, payroll PHL & Reguler, status I/A, ubah nama/NIK/HP) dengan tampilan tetap; diuji sama sampai rupiah.
**SCM:** diverifikasi sama dengan SCM.html (logika tidak diubah). **Nama tampil** "GW SUB/GW SEA" → "Gateway" (data & kode
tidak berubah). **Progres X/N** untuk semua proses panjang (job latar belakang, lanjut setelah refresh). Rincian: `README-PATCH-V59.md`.

## V58 (perbaikan) — SCM: periode baru tidak lagi kosong
Periode baru kini mengambil karyawan dari periode sebelumnya bila daftar bawaan site kosong. Tabel Absensi yang kosong
menampilkan penjelasan, tombol **Salin karyawan dari periode sebelumnya**, **Tampilkan semua karyawan**, dan **+ Tambah karyawan**
(juga di Mode periksa).

## V58 — Modul disatukan tanpa iframe, Dokumentasi Shelter dihapus, Ringkasan & tampilan baru
Proyek GW & SCM dipasang langsung di dashboard dan disimpan per baris; Master Data jadi sumber identitas & rekening;
pemindahan data lama dengan pratinjau; enkripsi SCM dihapus; Dokumentasi Shelter & Chrome Extension dihapus permanen;
antrean Perlu dicek hasil baca foto; Resign/Blacklist tidak ikut periode berikutnya; Excel di server; pencarian Ctrl+K;
isi ringkasan harian per pengguna; pulihkan cadangan dari dashboard; sidebar & Ringkasan baru (tren kehadiran per
site/Reguler/PHL); menu profil; isi absensi dengan keyboard; mode gelap & tampilan HP di modul; status simpan seragam;
backend dipecah per bagian; migrasi bernomor; satu skrip dashboard + CSP ketat. Rincian: `README-PATCH-V58.md`.

**Kolom Masuk Master Data:** bawaan bulan kini mengikuti bulan terakhir yang punya absensi (sebelumnya bulan berjalan,
sehingga di awal bulan semua tampil 0); muncul keterangan bila data proyek lama belum dipindah, dan daftar nama di absensi
proyek yang belum terhubung ke Master Data (tidak tampil untuk akun yang dibatasi site).
**GW Rekap absen manual:** kotak kosong kini bisa diklik untuk mengisi H/T/R secara manual, dan absen bisa dikosongkan.

**Perbaikan SCM "Mode periksa (layar penuh)":** layar penuh kini menutup sidebar & header dashboard (sebelumnya tertimpa),
scroll halaman dikunci selama mode periksa terbuka; palet huruf, jendela, dan notifikasi tampil di atas layar penuh;
Escape pertama menutup palet huruf, Escape berikutnya menutup mode periksa; Escape di kotak Cari (Ctrl+K) tidak lagi
ikut menutup mode periksa; warna H/S/I/A dan hijau/oranye tidak hilang saat baris disorot kursor (terang & gelap);
sorotan kolom/baris terbaca di mode gelap; kotak nama tidak lagi menimpa kolom Divisi.

## V57 — Peringatan GW/SCM, ringkasan harian, cadangan, kontrak dari templat, payroll, invoice & laporan
SCM: Kunci, kunci otomatis, dan ubah kata sandi dihapus; aturan 21 hari PKHL dihapus. Peringatan GW/SCM (hari kosong,
rekening, nama di luar Master Data, invoice belum dibuat/telat), ringkasan harian email + WhatsApp Cloud API, batas site di
modul, gambar SCM terenkripsi di server, cadangan database terjadwal, kontrak dari templat + nomor otomatis + keputusan
perpanjangan + OneDrive/SharePoint, slip gaji & file transfer bank, registri invoice & piutang + PDF, menu Laporan
(biaya/tagihan & karyawan per site per bulan), cocokkan rekening dengan Master Data, riwayat penempatan site.
Rincian: `README-PATCH-V57.md`.

## V56 — PKWT/PKHL tanpa dokumen ganda, menu Peringatan, perbaikan GW & SCM
Tautan dibandingkan per ID file Drive, kontrak kosong dilengkapi (bukan digandakan), Rapikan dokumen ganda, status baca per
dokumen, Ubah/Baca per kontrak, tampilan PKWT/PKHL dirapikan; menu Peringatan baru; Dokumentasi Shelter disembunyikan;
GW: spam 409, penanda proyek, peringatan palsu, arsip +10 hari; SCM: Kunci & kunci otomatis kembali, default parameter,
arsip +10 hari. Rincian: `README-PATCH-V56.md`.

## V55 — Masa berlaku PKWT/PKHL terbaca dari dokumen
Tombol "Baca dari dokumen" di form kontrak (PDF/tautan Google Drive), opsi impor Excel yang mengisi tanggal
kosong dari isi tautan, dan pengisian tanggal untuk dokumen lama yang belum bertanggal. Hasil selalu dikonfirmasi
pengguna; ada pemeriksaan NIK/nama/jenis dokumen dan OCR untuk PDF hasil scan. Rincian: `README-PATCH-V55.md`.

## V54 — Keamanan, hak akses, log, dan kelengkapan data karyawan
Token extension dibatasi, data penting disamarkan server + izin "Data penting", /docs dimatikan, menu BPJS/Log/
Data penting/Blacklist terpisah, peran tambahan, akses per pengguna & per site, tautan aktivasi, 2FA, kode
pemulihan, sesi & riwayat login, kotak masuk persetujuan + persetujuan dua orang + notifikasi, log dengan rantai
hash/filter server/ekspor/arsip, NIK unik, riwayat karyawan, impor Excel, gabung data ganda, konflik sinkron
tersimpan, kontrak PKWT berganda + pengingat + batas 5 tahun + kompensasi, PKHL satu aturan + aturan 21 hari,
pengingat BPJS, Ringkasan per akses dengan periode/site/ekspor/cetak. Rincian: `README-PATCH-V54.md`.

## V53 — Export Excel seluruh absensi proyek dalam 1 GW
Lihat `docs/riwayat-patch/README-PATCH-V53-EXPORT-ABSENSI-GW.md`.

## V50 — Halaman Input & Pengecekan Data PKWT/PKHL/BPJS + nomor HP ke WhatsApp
Lihat `docs/riwayat-patch/README-PATCH-V50-HALAMAN-PENGECEKAN-DAN-WA.md`.

## V48 — Impor Nomor BPJS dari KPJ
- Panel impor Excel khusus akun Tim BPJS pada Master Data Karyawan.
- Membaca kolom NIK dan KPJ dari sheet `data_upah`; pencocokan berdasarkan NIK 16 digit.
- Mengisi atau memperbarui `bpjs_number` tanpa membuat karyawan baru. Endpoint dilindungi pemeriksaan peran di backend.
- Ringkasan hasil impor dan audit tanpa menyimpan nilai NIK/KPJ di log.



## V47 — Fungsi & alur kerja (akun, Dokumentasi Shelter, Master Data, GW, SCM, Ringkasan)
Lanjutan V46, mengikuti keputusan pembahasan alur kerja. Skema lama tetap utuh; kolom/tabel baru
ditambahkan lewat migrasi otomatis saat server dijalankan. Endpoint lama, OCR, integrasi WhatsApp
(Chrome Extension IN/OUT), dan rumus gaji/invoice tidak diubah.

**1. Akun & hak akses**
- Hak akses per menu dengan dua level: **Lihat saja** dan **Boleh edit** (panel Pengaturan → Hak akses).
  Matriks disimpan di `app_meta.role_access`; backend menolak perubahan dari akun yang hanya bisa melihat.
- Semua urusan akun (buat, ubah peran, nonaktifkan, buka kunci, reset password, hapus, setujui
  pendaftaran, ubah hak akses) hanya oleh **akun kunci**.
- Hapus akun dua pilihan: **Sembunyikan** (nama tetap muncul di Log Aktivitas, bisa dipulihkan) atau
  **Hapus permanen** (wajib mengetik username). Akun kunci & akun sendiri tidak bisa dihapus.

**2. Dokumentasi Shelter**
- OCR stempel kamera GPS membaca **tanggal, jam, dan koordinat** (Lat/Long, desimal, derajat-menit-detik,
  LS/BT, nama bulan, AM/PM; offset GMT diabaikan). Tanggal/jam resmi = yang tercetak di foto.
- Nama tetap dari caption WhatsApp. Data tanpa koordinat, tanggal/jam tak terbaca, atau diisi manual
  **ditandai untuk diperiksa** (tidak dianggap valid otomatis) dan bisa difilter "Hanya yang perlu dicek".
- **Pulang ikut tanggal Masuk**: foto Pulang dipasangkan dengan Masuk terakhir karyawan yang sama dalam
  ≤ 20 jam (shift malam 29/11 22.00 → pulang 30/11 06.00 tercatat 29/11). Tanpa pasangan → tanda
  "Pulang tanpa Masuk". Pratinjau aturan tampil sebelum menyimpan.
- **Keterangan** wajib per absensi: GW SEA / GW SUB / SCM PROJECT (+ GW baru dari modul GW) dan site
  opsional. Saran otomatis dari site karyawan; dapat dikoreksi di dialog Koreksi.
- Rekap: kolom Keterangan dan Foto GPS (tanggal foto, koordinat + tautan peta, tanda validasi).
  **Unduh Excel per keterangan** (nama file mis. `rekap-absensi-2026-11-gw-sub.xlsx`); sheet Rincian
  menambah kolom keterangan, site, tanggal/jam di foto, lintang, bujur, sumber waktu, aturan tanggal,
  catatan validasi.
- Proses massal: kolom Keterangan (+ isi semua), baris tanpa koordinat/jam foto tidak dicentang otomatis.
- Tab antrean "Semua" menjadi **Arsip semua** (foto, PDF, Word, teks; dapat dicari, dokumen asli bisa dibuka).
- Kolom baru tabel `attendance`: photo_date, photo_time, latitude, longitude, time_source, project_label,
  project_site, validation_flags, paired_in_id, date_rule. Endpoint baru `GET /attendance/pair-in`.

**3. Master Data Karyawan**
- Pencocokan sinkron: NIK dulu, lalu nama saja (perusahaan tidak lagi dipakai). Site yang ditetapkan
  manual tidak ditimpa. Nama sama + NIK berbeda kini ditahan sebagai konflik (sebelumnya error 500).
- Tidak ada hapus permanen: status **Aktif / Resign / Blacklist** (Blacklist wajib alasan).
  NIK Blacklist yang muncul lagi → peringatan + data ditahan menunggu persetujuan akun RO/kunci.
- Kolom: Nama, NIK KTP, Posisi, No HP, Rekening & pemilik, PKHL (tautan Google Drive **atau** PDF),
  No BPJS, Status. Urutan Reguler lalu PHL, filter Reguler/PHL. NIK & rekening tersamar + tombol Tampilkan.

**4. GW SEA / GW SUB**
- **Tambah & edit GW**: kode, nama, jenis *satu shift (seperti SEA)* atau *per shift Pagi/Malam (seperti
  SUB)*, daftar shift, tarif awal Reguler/PHL. Karyawan, absen, dan tarif tiap GW terpisah. GW baru ikut
  menjadi pilihan keterangan di Dokumentasi Shelter dan folder Master Data.
- **Arsip otomatis** proyek yang bulannya sudah lewat; membuka/mengedit arsip wajib keterangan dan
  dicatat di Log Aktivitas.
- **Ambil dari Dokumentasi Shelter** (tab Input harian): bandingkan absensi berketerangan GW yang sudah
  disetujui dengan data modul (Baru / Sudah sama / Jam berbeda / Shift lain / belum ada di karyawan),
  centang, terapkan; setiap penerapan dicatat dan **bisa dibatalkan**.

**5. SCM PROJECT**
- Tombol **✎ Edit proyek** (nama, perusahaan, tarif, parameter); periode tetap lewat tombol tanggal.
- Arsip otomatis periode lalu: terkunci sampai diberi keterangan (tercatat di Log Aktivitas).
- **Ambil dari Dokumentasi Shelter** di tab Absensi (diterapkan di peramban karena data terenkripsi),
  dengan riwayat dan Batalkan.

**6. Tampilan modul**
- Satu scroll: saat modul GW/SCM dibuka, halaman dashboard tidak ikut bergulir; iframe mengisi layar.

**7. Ringkasan (monitoring)**
- Tambahan: absensi per keterangan bulan ini (Masuk, Pulang, orang, perlu dicek), status & kelengkapan
  Master Data (NIK, HP, rekening, BPJS, PKHL), proyek GW & SCM (HC, hari hadir, upah, tagihan per
  periode, aktif/arsip), dokumen masuk per jenis, aktivitas 24 jam. Modul hanya mengirim angka agregat
  (tanpa nama/NIK/rekening) ke `POST /api/v1/shelter/module-summary`.

**Endpoint baru V47**: `DELETE /auth/users/{id}?mode=hide|permanent|restore`, `GET/PUT /auth/role-access`,
`GET /shelter/employee-reviews`, `POST /shelter/employee-reviews/{id}/decide`, `GET /shelter/attendance/pair-in`,
`GET /shelter/attendance/for-module`, `POST /shelter/module-pull-log`, `POST /shelter/module-archive-log`,
`POST /shelter/module-summary`. Parameter baru: `project_label`, `flagged` (rekap & ekspor), `link_url` (PKHL).

## V46 — Enterprise Redesign (UI/UX menyeluruh)
Hanya lapisan tampilan. `main.py`, endpoint API, database, hak akses, OCR, extension, dan perhitungan
tidak berubah. Rincian ada di `UI-UX-REDESIGN.md`, hasil uji di `TESTING-REPORT.md`.

**Design system**
- SHELTER ENTERPRISE DESIGN SYSTEM dalam satu file `backend/assets/ds-v46.css` menggantikan CSS V42
  yang tertanam di `dashboard.html`. Palet Navy #101D33 / Blue #2457A6, radius 8/12/14, tinggi input
  40 px.
- Font Inter disajikan lokal (`assets/fonts`, lisensi OFL); tidak lagi memuat Google Fonts.
- `ds-v46-module.css` menyelaraskan modul GW dan SCM lewat token yang sama (SCM tetap beraksen hijau).
- `app-v46.js`: navigasi, breadcrumb, sidebar diciutkan + tooltip, laci menu ponsel, Ringkasan,
  panel Detail karyawan, paginasi, stempel waktu, zoom foto, dan validasi formulir.
- Rute baru `GET /dashboard/assets/{path}` (hanya CSS/JS/font/SVG di folder assets).

**Halaman**
- Sidebar: Menu utama · Modul aplikasi · Pengaturan (Profil & Akun, Persetujuan, Pengguna & Akses,
  Log Aktivitas). Header: breadcrumb, judul, Muat ulang, tanggal, akun.
- Ringkasan: 5 KPI, tren kehadiran harian/bulanan, status & komposisi karyawan, distribusi per site,
  perlu perhatian, aktivitas terbaru, aksi cepat. Semua dari API yang sudah ada.
- Master Data: tabel 7 kolom, aksi ringkas (menu ⋯), panel Detail dengan data sensitif tersamar,
  paginasi, status kelengkapan pada folder site, formulir 4 kelompok dua kolom.
- Dokumentasi Shelter: KPI antrean sebagai filter, pemeriksaan tiga bagian, empat stempel waktu
  dipisahkan (dokumen/OCR, WhatsApp, impor, diproses), dan zoom foto.
- Pengaturan: navigasi internal; panel Hak Akses (matriks); tabel Pengguna dengan Username dan
  tanggal Dibuat; Log Aktivitas dengan filter jenis dan periode serta dialog Detail.
- GW SEA / GW SUB: tab dikelompokkan (Proyek, Operasional, Pengendalian, Kompensasi, Administrasi);
  zoom bawaan 100%.
- SCM PROJECT: header, tab, kartu, dan tombol diselaraskan dengan aksen hijau.

**Perbaikan bug**
- Ponsel: laci menu kini tertutup setelah memilih menu, punya latar penutup, dan bisa ditutup dengan
  Esc. Sebelumnya laci tetap terbuka dan menutupi halaman.
- Catatan modul "Data JNT disimpan terenkripsi" tidak lagi tampil di modul GW.
- Label log aktivitas yang belum diterjemahkan (`attendance_batch_saved`,
  `document_ocr_extracted`, `document_uploaded_for_ocr`).
- Catatan patch lama dipindahkan ke `docs/riwayat-patch/`.


## V45 — Perbaikan SCM PROJECT
- Unduh Excel dan cadangan terenkripsi kini benar-benar mengunduh file di Dashboard (dulu hanya muncul "Unduhan tidak
  tersedia").
- Sinkron ke Master Data: Processing → Reguler (dulu "Belum ditentukan"), setiap karyawan membawa site proyeknya, dan
  nama yang sama di site berbeda tidak digabung.
- Banner migrasi "jam kerja 9 jam" tidak muncul lagi di data kosong; status sinkron tidak lagi salah tertulis
  "Server tidak aktif".

## V38 — Chrome Extension 2.0.0
- Nama grup dibaca dari percakapan yang dibuka (dulu salah membaca panel profil); jam & tanggal pesan kini terbaca
  (dulu selalu kosong).
- Foto profil, stiker, dan pratinjau buram tidak lagi terkirim sebagai foto absensi; foto belum terunduh ditandai.
- Jenis Masuk/Keluar dideteksi per pesan dari caption dan bisa diubah per pesan; caption "Nama - Perusahaan" juga
  diterima.
- Pindai rentang (hari ini / kemarin / sejak tanggal) dengan gulir otomatis; hanya pesan berfoto yang dicentang.
- Impor berjalan di latar belakang (popup boleh ditutup), dengan jumlah terkirim / sudah pernah diimpor / gagal dan
  alasannya.
- Simpan & tes koneksi (endpoint backend baru `GET /whatsapp/ping`); pemindai disuntik ulang otomatis setelah
  extension diperbarui.

## V37 — Proses banyak pesan sekaligus
- Kotak centang di antrean, "Pilih semua", "Pilih yang siap disimpan", dan Shift+klik untuk rentang.
- Tabel proses massal: jam di setiap foto dibaca otomatis (3 paralel) atau memakai waktu pesan WA. Status per baris
  Siap / Cek jam / Pilih karyawan; karyawan, tanggal, jam, dan jenis bisa dilengkapi langsung di tabel.
- Simpan sekaligus lewat `POST /attendance/batch`: setiap baris diproses sendiri, dan baris yang gagal menampilkan
  alasannya.
- Tolak massal dengan satu alasan lewat `POST /imports/batch-status`. Maksimal 200 per proses; hanya Relation Officer.

## V36 — Dokumentasi Shelter satu halaman, satu proses
- Lima tab (Data WhatsApp, Verifikasi, OCR, Rekap, Laporan) digabung menjadi satu halaman: antrean di kiri, foto dan isian
  di kanan, rekap dan Unduh Excel di bawah.
- Satu proses per pesan: Simpan ke rekap (sekaligus memverifikasi) atau Tolak dengan alasan, lalu otomatis ke pesan
  berikutnya. Antrean dikerjakan dari pesan terlama.
- Karyawan dicocokkan dari caption ke Master Data, atau dipilih dari daftar saran bila caption kosong/salah ketik
  (`employee_id`).
- Jam dibaca otomatis dari foto saat pesan dibuka (bila AI Vision aktif); tanpa AI Vision, jam diisi dari waktu pesan
  WhatsApp. Jam yang diubah manual tidak ditimpa.
- Penolakan wajib alasan; alasan, pemeriksa, dan waktu tampil di halaman dan tercatat di log. Ada tombol "Periksa ulang".
- Chip jumlah per status, filter bulan dan cari otomatis, pencarian tidak lagi di JSON mentah, "Lihat di rekap" menyorot
  baris rekap.
- Perbaikan: filter Jenis di rekap tidak lagi error 500.

## V35 — Perbaikan Dokumentasi Shelter
- Satu pesan WhatsApp = satu data rekap (409 bila disimpan ulang); simpan absensi otomatis memverifikasi pesan sumber.
- Koreksi (tanggal/jam/jenis) dan hapus rekap oleh Relation Officer, wajib alasan, tercatat di log; data hapus diarsip
  dan pesan sumber kembali "Perlu pemeriksaan".
- Impor ganda bersamaan dicegah; jenis lampiran diperiksa dari isi file (SVG/HTML ditolak); header aman saat lampiran
  dibuka.
- Excel memisahkan nama sama beda perusahaan, tanpa data terhapus, bulan default WIB; daftar impor tanpa query per baris.
- Tampilan: Lihat/Unduh lampiran berfungsi, status berwarna + "Di rekap", tombol sesuai status, waktu WIB, pesan
  panjang diringkas, status OCR informatif, aksi Koreksi/Hapus di rekap, subnav terbaca, huruf OCR seragam.

## V34 — Akun kunci wajib Relation Officer
- Akun kunci selalu Relation Officer aktif. Saat start, akun kunci yang bukan Relation Officer atau nonaktif dicabut dan
  dipindah ke Relation Officer aktif paling awal; hanya satu akun kunci.
- Layar "Buat akun Relation Officer utama" juga muncul bila akun lain ada tetapi tidak ada Relation Officer aktif. Akun
  lain tetap bisa login.
- Skrip `jadikan_akun_kunci.py` untuk menjadikan akun tertentu Relation Officer + akun kunci dari server.

## V33 — Akun kunci dari pendaftar pertama
- Tidak ada akun bawaan; pendaftar pertama langsung menjadi Relation Officer utama (🔑 akun kunci) tanpa persetujuan.
- Akun kunci tidak bisa dinonaktifkan, diturunkan perannya, diubah namanya, atau direset password-nya oleh akun lain;
  pemiliknya bisa menyerahkan status kunci ke Relation Officer lain.
- `OWNER_SETUP_CODE` opsional untuk mengamankan pendaftaran pertama.
- Skrip `reset_owner_password.py` untuk pemulihan password akun kunci di server.
- Perbaikan: kartu login/daftar yang tinggi kini bisa digulir; WIB punya cadangan UTC+7 bila data zona waktu tidak ada.

## V32 — Pengaturan & pendaftaran akun
- Menu Pengaturan di bawah sidebar: Akun saya (semua peran), Persetujuan pendaftaran, Pengguna & Akses, Log aktivitas
  (Relation Officer).
- Form **Daftar akun** di layar login (Personalia/Recruitment/Tim BPJS) dengan persetujuan Relation Officer, yang dapat
  memilih peran akhir. Pendaftar melihat status "menunggu" atau "ditolak + alasan" saat login. Dibatasi 5 pendaftaran
  per perangkat per jam.
- Badge jumlah pendaftaran yang menunggu persetujuan.

## V31 — Login username/password & hak akses
- Login akun menggantikan token tunggal; `API_TOKEN` khusus Chrome Extension.
- 4 peran: Relation Officer (seluruh fitur); Personalia, Recruitment, Tim BPJS (Master Data). Ditegakkan di backend,
  dan endpoint baru otomatis tertutup untuk peran Master Data.
- Password PBKDF2, aturan password, kunci 15 menit setelah 5 kali gagal, sesi 12 jam, wajib ganti password sementara.
- Halaman Pengguna & Akses dan log aktivitas (perubahan Master Data dicatat tanpa nilai NIK/BPJS/rekening).

## V30 — Perbaikan menyeluruh
- Revisi dokumen modul (data tidak saling timpa); polling modul diperlambat saat tidak dilihat.
- Jumlah folder dihitung backend, ditambah rincian Reguler/PHL; ganti nama/hapus folder; pindah massal.
- NIK/BPJS/rekening disamarkan dan diambil per karyawan; perbandingan token aman; banner bila `API_TOKEN` kosong.
- Ringkasan memakai WIB; ExcelJS lokal opsional.
- Tampilan: tabel 8 kolom, panel samping untuk edit, dialog/toast seragam, kartu folder & menu sidebar terbaca, perapian
  CSS dan header mobile.

## V29 — Perbaikan sinkron Master Data
- Simpan karyawan di modul tidak lagi berakhir `ReferenceError`.
- Data modul tidak lagi dikosongkan saat koneksi gagal (mencegah tertimpa data kosong).
- ID dokumen `…master--all~N` diterima backend, sehingga sinkron dan master di atas 250 karyawan berjalan.
- Sinkron GW SUB/GW SEA dijalankan backend langsung dari database (`sync-from-store`).
- Site sesuai proyek tujuan; status sinkron, panel "Perlu diperiksa", dan pencocokan NIK → nama.


## V40 — Pusat OCR & Ekstraksi Dokumen Dashboard
- Menambahkan antrean OCR dokumen untuk foto, PDF teks/scanned PDF, dan Word DOCX.
- Menyimpan hasil ekstraksi terpisah dari data impor asli melalui tabel `document_extractions` (migrasi aditif).
- Menambahkan unggah manual dari Dashboard sebagai fallback bila WhatsApp Web tidak menyediakan file asli ke extension.
- Extension 1.3.0 mencoba mengambil file PDF/DOCX asli dari tautan lampiran WhatsApp Web yang tersedia.
- Menjaga antrean absensi, master data, login, dan rekap yang sudah ada.
