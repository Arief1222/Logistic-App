# Review V58 — perbaikan label menu Nomor BPJS

Pemeriksaan paket V58 menemukan:
- Kolom `Jumlah Masuk` masih ada di tabel Master Data dan frontend membaca `attendance_in_count`.
- Backend menghitung nilai tersebut dari absensi proyek GW/SCM untuk bulan yang dipilih.
- V58 membutuhkan pemindahan data proyek lama melalui Pengguna & Akses → Pemindahan data proyek. Bila belum diterapkan, jumlah belum dapat dihitung.
- Hak akses BPJS sudah memiliki key `bpjs` di matriks; namun label menu dan label matriks masih tertulis `BPJS`, bukan `Nomor BPJS` seperti tab yang diminta sebelumnya.

Perbaikan yang diterapkan pada salinan ini:
- Menampilkan nama sidebar sebagai **Nomor BPJS**.
- Mengubah label pada matriks Hak Akses menjadi **Nomor BPJS**.
- Mempertahankan key izin `bpjs`, sehingga konfigurasi izin lama tetap kompatibel dan tidak dibuat key izin baru yang akan memutus hak akses yang sudah tersimpan.

Catatan:
- Tidak mengubah atau menghapus data absensi proyek.
- Jumlah Masuk tidak dipaksa menjadi angka tertentu. Pastikan migrasi/pemindahan data proyek V58 telah dipratinjau dan diterapkan pada database yang dipakai. Jika sudah diterapkan tetapi nilai tetap 0, perlu memeriksa database dan kecocokan identitas absensi (nama/NIK) pada data proyek.

## Verifikasi kode
- `python -m compileall` backend: berhasil.
- `node --check backend/assets/app.js`: berhasil.
- `tests/test_v58_projects.py`: 6 lulus (termasuk hitungan Jumlah Masuk, bulan otomatis, dan nama absensi belum terhubung).
- `tests/test_v54_accounts_audit.py`: 13 lulus.
- Seluruh `tests`: belum selesai dalam batas waktu uji; proses mencapai 38 tes sebelum timeout. Karena itu tidak dinyatakan lulus penuh.
