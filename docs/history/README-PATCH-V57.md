# Patch V57 — Peringatan GW/SCM, ringkasan harian, cadangan otomatis, kontrak dari templat, payroll, invoice & laporan

Semua perubahan bersifat tambahan. Login, hak akses, persetujuan, log berantai, enkripsi SCM, dan sinkronisasi karyawan
tidak diubah kecuali yang disebut di bawah.

## 1. SCM PROJECT — yang dihapus
- Tombol **🔒 Kunci**, pengaturan **Kunci otomatis**, dan tombol **Ubah kata sandi & kode pemulihan** dihapus.
  Data SCM tetap terenkripsi (kunci modul diambil dari server setelah login, seperti V56).
- Endpoint `verify-password` yang hanya dipakai fitur kunci ikut dihapus.

## 2. Aturan 21 hari PKHL dihapus
Kolom, filter, butir Ringkasan, dan peringatan "PKHL > 21 hari" dihapus seluruhnya. PKHL kini hanya mengikuti masa berlaku dokumen.

## 3. Peringatan mencakup GW & SCM
Menu **Peringatan** menambah baris per proyek (filter *GW* / *SCM*):
| Butir | Kapan muncul |
|---|---|
| Hari absensi belum diisi | Ada tanggal dalam periode yang lewat tanpa isian |
| Rekening belum lengkap / bank tidak diterima | Karyawan yang bekerja tanpa nomor rekening, bank, atau nama pemilik |
| Nama absensi belum ada di Master Data | Nama di proyek tidak cocok dengan Master Data (nama hanya dicocokkan, tidak disimpan server) |
| Invoice periode lalu belum dibuat | Periode sudah selesai, ada tagihan, tetapi belum ada nomor invoice |
| Invoice telat dibayar | Invoice terkirim melewati jatuh tempo (menu *Invoice*) |

Angka dikirim modul saat proyek dibuka/disimpan. Baris hanya tampil untuk modul dan site yang boleh dilihat akun.

## 4. Ringkasan harian (email + WhatsApp Cloud API)
- **Profil & Akun → Ringkasan harian**: tiap pengguna memilih email dan/atau WhatsApp, nomor WA, lalu **Kirim uji**.
- Dikirim setiap hari pukul `DIGEST_HOUR` (WIB) berisi jumlah peringatan merah/kuning/ungu sesuai akses pengguna.
- Email memakai pengaturan SMTP yang sudah ada. WhatsApp memakai **WhatsApp Cloud API (Meta)**: isi `WA_CLOUD_TOKEN`,
  `WA_PHONE_NUMBER_ID`, dan buat templat yang **disetujui Meta** bernama `WA_TEMPLATE_NAME` dengan 5 parameter body:
  `{{1}}` nama, `{{2}}` merah, `{{3}}` kuning, `{{4}}` ungu, `{{5}}` tautan dashboard.

## 5. Batas site di modul GW & SCM
Akun yang dibatasi site hanya melihat proyek GW/SCM site-nya (daftar proyek, beranda, pilihan proyek).
Ringkasan, peringatan, invoice, dan laporan juga disaring di server.
> Catatan: isi mentah modul (penyimpanan modul) masih satu berkas per modul, jadi pembatasan di dalam modul dilakukan di
> tampilan. Untuk pemisahan mutlak antar-site, beri akun tersebut akses modul hanya bila memang perlu.

## 6. Gambar absensi SCM di server (terenkripsi)
Gambar absensi dienkripsi di browser (AES-GCM, kunci modul) lalu disimpan di server (`DATA_DIR/module-files`), sehingga
bisa dibuka dari perangkat lain. Bisa dimatikan di pengaturan keamanan SCM (*Simpan salinan gambar absensi (terenkripsi) di server*). Maks 6 MB per gambar.

## 7. Cadangan database terjadwal
- Setiap hari pukul `BACKUP_HOUR` (WIB): salinan SQLite yang konsisten, diperiksa integritasnya, dikompres, disimpan
  `BACKUP_KEEP_DAYS` hari. Opsional: salinan kedua (`BACKUP_COPY_DIR`), ikut lampiran (`BACKUP_INCLUDE_FILES`), dan Google Drive (`BACKUP_TO_DRIVE`).
- **Pengguna & Akses → Cadangan database** (khusus pemilik): daftar, **Buat cadangan sekarang**, unduh.
- Ringkasan menampilkan peringatan bila cadangan terakhir lebih dari 2 hari.

## 8. Kontrak PKWT/PKHL
- **Templat dokumen**: unggah templat Word (.docx) berisi penanda seperti `{NAMA}`, `{NIK}`, `{UPAH}`, `{UPAH_TERBILANG}`,
  `{TANGGAL_MULAI}`, `{JANGKA_WAKTU}`, `{NOMOR}` (daftar lengkap di dialog). Tanpa templat dipakai templat bawaan.
- **📝 Buat dokumen dari templat**: data karyawan terisi otomatis, nomor kontrak urut otomatis
  (pola bisa diatur, mis. `{SEQ}/PKWT-DIRECT/HRD-SIG/{KODE}/{BULAN_ROMAWI}/{TAHUN}`), hasil diunduh sebagai .docx.
- **Alur perpanjangan**: tombol **Keputusan** per kontrak → *Diperpanjang* (periode berikutnya disiapkan) atau
  *Tidak diperpanjang* (wajib alasan). Peringatan "segera berakhir" berubah menjadi *Tidak diperpanjang — siapkan pengakhiran*
  atau *akan diperpanjang, buat kontrak baru*; pengingat kompensasi tetap berlaku.
- **OneDrive / SharePoint**: tautan `1drv.ms`, `onedrive.live.com`, dan `*.sharepoint.com` bisa dibaca seperti Google Drive
  (file harus dibagikan "siapa saja yang memiliki tautan").

## 9. Gaji & payroll (GW dan SCM)
- **🧾 Slip gaji (PDF / WhatsApp)**: slip per karyawan, cetak/simpan PDF semua atau per orang, dan tombol kirim WhatsApp (wa.me).
- **🏦 File transfer bank**: pilih format **Umum, BCA, BRI, BNI, Mandiri, BTN, BSI**; pemisah koma/titik koma.
  Karyawan tanpa rekening atau beda bank dilaporkan dan tidak ikut. **Cocokkan dengan contoh file dari bank Anda sebelum diunggah.**
- PPh 21 belum dihitung (sesuai pilihan).

## 10. Invoice & Piutang
- Di tab Invoice modul: **Daftarkan & beri nomor** (urut otomatis, pola `INV/{SEQ4}/SIG/{BULAN_ROMAWI}/{TAHUN}`) dan **Cetak PDF**.
- Menu baru **Invoice & Piutang**: total ditagih/dibayar/sisa/telat, piutang per klien, status *Draf → Terkirim → Lunas*,
  pembayaran sebagian, ubah jatuh tempo, pembatalan dengan alasan. Badge merah di sidebar untuk invoice telat.

## 11. Laporan lintas modul (menu baru **Laporan**)
- **Biaya & tagihan per site per bulan** (GW + SCM) dengan grafik tren dan selisih, serta jumlah yang dibayar dari registri invoice.
  Angka tersimpan per bulan di server, jadi tetap ada walau proyeknya dihapus dari modul.
- **Karyawan aktif per site** per bulan, dengan **masuk** dan **keluar**. Sejak V57 dicatat harian otomatis; bulan sebelumnya
  dihitung dari tanggal masuk/keluar dan site saat ini (ditandai `*` = perkiraan).
- **Unduh CSV**. Rentang 3–24 bulan.

## 12. Master Data — satu identitas lintas modul
- **Rekening dua arah**: perubahan rekening di GW/SCM tetap dikirim ke Master Data lewat sinkronisasi (mengikuti aturan
  persetujuan). Arah sebaliknya: tombol **🔄 Cocokkan rekening dengan Master Data** di tab Gaji (GW) / Payroll (SCM)
  menampilkan perbedaan dan mengambil data Master Data untuk baris yang dicentang. Jejak: log aktivitas server,
  log modul SCM, dan penanda `bkFrom` di GW. Perlu izin *Data penting*.
- **Riwayat penempatan**: dialog **Riwayat perubahan** karyawan kini menampilkan urutan site (Site A → Site B) beserta tanggalnya.

## Pengaturan baru (.env)
`SCHEDULER_ENABLED`, `BACKUP_*`, `DIGEST_HOUR`, `WA_*`, dan `CONTRACT_READER_HOSTS` yang memuat host Microsoft — lihat
`backend/.env.example`. Jalankan penjadwal hanya di **satu** proses.

## Belum diuji langsung
Pengiriman email SMTP dan WhatsApp Cloud API ke layanan sungguhan, unggah file bank ke internet banking, dan unduh dari
OneDrive/SharePoint asli (diuji dengan tiruan). Sertakan `exceljs` vendor bila ekspor Excel modul memerlukannya.
