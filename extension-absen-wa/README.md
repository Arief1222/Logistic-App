# WA Tools · Monitoring Center (extension Chrome)

Satu extension untuk WhatsApp Web, dua fitur (pilih di bagian atas popup):

- **Monitor Absensi** — membaca foto & pesan dari **satu grup WhatsApp Web** yang dipilih, lalu mengirimkannya ke dashboard
  (`/api/v1/absen-wa/ingest`). Foto diambil dalam resolusi penuh; antrian disimpan di IndexedDB sehingga aman saat server offline.
- **Rekap Permintaan** (dari WA Tools 1.0) — tombol **Rekap** di pojok kanan bawah WhatsApp Web: permintaan PHL/MP di chat diurai
  otomatis, gambar tabel kuota dibaca **PaddleOCR di server** (dulu Tesseract.js di browser). Gambar bisa **diseret & dilepas**
  (atau ditempel Ctrl+V) ke panel / ke popup. Hasilnya dikirim ke dashboard: **Proyek → Absen WA → Rekap permintaan**.
- Tiap ±1 menit extension melaporkan statusnya (grup, antrian, jumlah pesan) → dashboard tab **Ringkasan**.

Parser rekap (`utils/rekap/ocrtable.js`, `utils/rekap/permintaan.js`) juga dipakai dashboard — salinannya ada di
`frontend/public/legacy/helpers/rekap-*.js` dan dites harus sama persis (`npm run test:legacy` di folder frontend).

## Memasang (tanpa membangun ulang)
1. Ekstrak zip extension (unduh dari dashboard: tab **Absen WA** → Kunci extension & cara pasang).
2. Chrome → `chrome://extensions` → aktifkan **Mode pengembang** → **Muat yang belum dibuka** → pilih folder hasil ekstrak.
3. Klik ikon extension → **Server dashboard**: tempel **kode sambung** (atau alamat + kunci `shwa_…`) → **Simpan & tes** → **Izinkan**.
   Rekap Permintaan memakai server & kunci yang sama (dibutuhkan untuk OCR gambar).
4. Buka WhatsApp Web → buka grup absen → **Pakai chat yang dibuka** → **Simpan** → **Start Monitoring**.
   Gulir ke atas di grup untuk mengambil pesan lama (filter tanggal ada di popup).

## Membangun dari source
```
npm install
npm run build        # hasil: .output/chrome-mv3
npm run zip          # hasil: .output/*.zip
```
Tidak ada lagi `.env.local`: alamat server & kunci diisi dari popup dan disimpan per browser.

## Privasi
- Hanya grup yang namanya diisi di popup yang dibaca, dan hanya saat **Start Monitoring** aktif.
- Izin akses jaringan hanya untuk alamat dashboard yang Anda simpan.
