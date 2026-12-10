# Patch V62 — Absen WA (extension Chrome untuk WhatsApp Web)

Fitur dari proyek **wa-attendance** (extension WXT + backend Go + frontend Next.js) dipindahkan ke dashboard:
extension tetap dipakai (disesuaikan), sedangkan backend & tampilan Go/Next.js **tidak dipakai lagi** — logikanya ditulis
ulang di Python, data di PostgreSQL dashboard, dan tampilannya berupa tab baru **Absen WA** di modul **SCM** dan **Gateway**
(grup *Operasional*). Berlaku di atas V61 (PostgreSQL + aturan NIK).

## Cara kerja
1. Extension di WhatsApp Web membaca **satu grup** yang dipilih (hanya saat *Start Monitoring*): foto resolusi penuh,
   caption, pengirim, dan waktu kirim. Antrian disimpan di browser (IndexedDB) dan dikirim ulang otomatis bila server offline.
2. Server menerima lewat `POST /api/v1/absen-wa/ingest` dengan **kunci extension**, memeriksa isi foto (JPEG/PNG/WEBP,
   maks. 10 MB, SHA-256 dicocokkan), menolak pesan ganda (data-id WhatsApp), lalu menyimpan foto dengan nama acak.
3. Tiap menit server membaca **stempel waktu kamera** di pojok kanan bawah foto (mis. `26 Nov 2026 07.58.25`) dengan
   Tesseract. Hasil baru dipakai bila dua percobaan berbeda membaca waktu yang sama (anti salah baca). Tombol
   *Baca stempel foto* menjalankannya segera (progres X/N).
4. Di tab **Absen WA** proyek: daftar foto periode itu dengan usulan **karyawan**, **tanggal**, dan **jam masuk**:
   - Tanggal: stempel foto bila ada di periode proyek → waktu kirim. Bila keduanya berbeda, diberi catatan.
   - Karyawan: NIK 16 digit di caption → ejaan yang pernah dicocokkan (alias, dipakai bersama Absen OCR) → nama persis
     satu orang (**Cocok**, otomatis dicentang) → kandidat **Mirip** (★, diputuskan admin) / **Nama kembar** / **Tidak ketemu**.
   - Kata umum di caption (ABSEN, SHIFT, MALAM, HADIR, PAK, …) diabaikan.
5. **✓ Masukkan ke absensi** → modul menulis absensinya sendiri (adaptor yang sama dengan Absen OCR):
   - **SCM**: status **H** pada tanggal itu; telat & keterangan hari itu **tidak diubah**; Ctrl+Z membatalkan.
   - **Gateway**: entri harian dengan **jam masuk** (penanda sumber `WA`); entri yang sudah ada (mis. mesin absen) tidak diubah.
   Foto lalu ditandai *sudah dimasukkan* (tidak bisa dimasukkan ke proyek lain), dan ejaan caption yang dikoreksi disimpan
   sebagai alias sehingga foto berikutnya langsung **Cocok**.
6. Foto bukan absen → **Abaikan**. Salah masuk → **Lepas tanda** (absensi di modul diubah manual).

## Memasang
### Server
1. Cadangkan database (Pengaturan → Pengguna & Akses → *Buat cadangan sekarang*).
2. Ganti folder proyek dengan V62 lalu jalankan seperti biasa. **Migrasi 10** berjalan otomatis (tabel `wa_ext_keys`,
   `wa_messages`, `wa_links`). Tidak ada paket Python baru. Tekan Ctrl+Shift+R sekali di browser.
3. Tesseract sudah dipakai sejak V60 (Docker sudah menyertakannya). Tanpa Tesseract, tanggal & jam memakai waktu kirim.

### Extension (sekali per komputer admin)
1. Akun kunci: buka SCM/Gateway → tab **Absen WA** → **Kunci extension & cara pasang** → **Unduh extension (.zip)**, ekstrak.
2. Chrome → `chrome://extensions` → **Mode pengembang** → **Muat yang belum dibuka** → pilih folder hasil ekstrak.
3. Di panel yang sama, **Buat kunci** (beri nama & pilih site; disarankan satu kunci per site) → salin kunci (tampil sekali).
4. Klik ikon extension → **Server dashboard**: isi alamat dashboard (mis. `https://absen.perusahaan.id`) dan kunci →
   **Simpan & tes** → Chrome menanyakan izin akses ke alamat itu → **Izinkan**.
5. Buka WhatsApp Web → buka grup absen → di extension **Pakai chat yang dibuka** → **Simpan** → **Start Monitoring**.
   Untuk mengambil foto lama, gulir ke atas di grup (filter tanggal tersedia di popup).

## Keamanan & privasi
- Kunci extension disimpan sebagai hash SHA-256; teks kunci hanya tampil sekali. Kunci bisa dicabut kapan saja; batas
  600 kiriman/menit per kunci. Pembuatan/pencabutan kunci hanya akun kunci dan tercatat di Log Aktivitas (tanpa teks kunci).
- **Kunci ber-site**: foto yang dikirim dengan kunci site X hanya terlihat oleh akun yang boleh melihat site X, dan hanya
  muncul di proyek site X. Site proyek ditentukan server (bukan dikirim browser).
- Hak akses tab mengikuti menu modul: SCM = *SCM*, Gateway = *Gateway* (Lihat = melihat foto & usulan, Edit = memasukkan,
  mengabaikan, membaca stempel).
- Extension hanya meminta izin `storage`, `alarms`, dan akses ke **satu alamat dashboard** yang disimpan (diminta saat
  menyimpan). Hanya grup yang dipilih yang dibaca. Tidak ada lagi `.env.local` berisi kunci di dalam extension.
- Foto & pesan dihapus otomatis setelah `ABSEN_WA_RETENTION_DAYS` hari (bawaan 120). Absensi yang sudah ditulis tetap.

## `.env` (opsional)
| Variabel | Bawaan | Keterangan |
|---|---|---|
| `ABSEN_WA_RETENTION_DAYS` | 120 | Hapus foto & pesan setelah N hari (0 = simpan) |
| `ABSEN_WA_TIMEZONE` | Asia/Jakarta | Zona waktu jam WhatsApp Web |
| `ABSEN_WA_RATE_PER_MIN` | 600 | Batas kiriman per kunci per menit |

## Berkas baru / berubah
Baru: `backend/absen_wa.py` (logika murni: caption → nama, pencocokan, tanggal & stempel foto), `backend/absen_wa_store.py`
(penyimpanan), `backend/sections/22_absen_wa.py` (endpoint `/api/v1/absen-wa/*`, tugas berkala), `backend/assets/v62-wa.js`
(tab bersama), `backend/extension/dokumentasi-shelter-absen-wa.zip` (extension siap pasang), `extension-absen-wa/`
(source extension), uji `tests/test_v62_absen_wa.py`.
Berubah: `migrations.py` (migrasi 10), `modules/scm/module.js` & `modules/gw/module.js` (tab Absen WA; roster membawa NIK &
jenis; penulisan WA tidak mengubah telat/keterangan SCM dan mencatat jam masuk di Gateway), `dashboard.html`, `dashboard.py`
(V62), `.env*.example`, `tests/js/ocr_adapter.test.js`, `tests/test_v59_migrations.py`.

Perubahan pada extension dibanding `wa-attendance`: alamat server & kunci diisi dari popup (bukan saat build), izin host
diminta saat runtime hanya untuk alamat itu, endpoint `/api/v1/absen-wa/*` dengan header `X-Extension-Key`, nama tampilan.
Pembacaan WhatsApp Web (pemindai pesan, antrian foto, tanggal, selector) tidak diubah.

## Uji
`cd backend && python -m pytest -q tests` (butuh PostgreSQL, lihat V61) dan `node --test tests/js/*.test.js`.
Hasil: **202 lulus, 3 dilewati** · JS **29 lulus**. Kasus uji Go `warekap` dipindahkan apa adanya dan lulus.
Diuji juga di Chromium: alur SCM & Gateway dari pratinjau sampai absensi tertulis, pembuatan kunci, popup extension, dan
pengiriman sungguhan dari service worker extension ke server (ping, foto + teks, status "terhubung").

## Batasan
- Extension dipasang lewat *Muat yang belum dibuka* (belum diterbitkan di Chrome Web Store); Chrome bisa menampilkan
  peringatan mode pengembang saat dibuka.
- WhatsApp Web bisa berubah sewaktu-waktu; bila pesan tidak terbaca, selector di `extension-absen-wa/utils/whatsapp/selectors.ts`
  perlu diperbarui lalu extension dibangun ulang (`npm install && npm run build`).
- Stempel waktu dibaca untuk format kamera seperti "26 Nov 2026 07.58.25" di kanan bawah foto. Format lain tetap memakai
  waktu kirim.
- Satu foto = satu orang & satu tanggal. Foto berisi banyak orang atau daftar absen teks dari grup belum diolah otomatis
  (pesan teks tetap tersimpan dan bisa dilihat lewat API daftar pesan).
- Absen WA hanya menulis **Hadir**; izin/sakit dari caption belum dibaca.
