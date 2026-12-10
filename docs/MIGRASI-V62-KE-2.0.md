# Migrasi V62 → 2.0: peta kode

V62 memuat 22 berkas `backend/sections/*.py` ke **satu ruang nama global** (`exec` berurutan di `main.py`), sehingga
setiap bagian bisa memakai nama dari bagian lain tanpa impor. Di 2.0 kode yang sama dipindah ke paket `app` dengan
**impor eksplisit**:

- Endpoint (`@app.get/post/...`) dipindah ke `router.py` domainnya (`@router.get/...`), bersama aturan hak aksesnya
  (`ENDPOINT_ACCESS`, `OWNER_ONLY_ENDPOINTS`, `ANY_USER_ENDPOINTS`).
- Fungsi & konstanta lain tetap di modul logika domain (`service.py` dan modul pendukung).
- Pemanggilan yang dulu berjalan saat impor (membuat tabel, migrasi, membersihkan berkas sementara, menandai job yang
  terputus, mengisi template bawaan) sekarang berurutan di `app/bootstrap.py → run_startup()`.
- Pemakaian nama dari bagian yang dimuat **belakangan** (mis. `auth` memakai `approvals`) diimpor di dalam fungsi
  (ditandai komentar `impor tertunda`) agar tidak terjadi impor melingkar.
- `_run_change` yang dulu ditimpa oleh bagian 16 kini memakai daftar handler eksplisit
  (`approvals.service.CHANGE_HANDLERS`; impor ZIP PKHL mendaftarkan `_pkhl_zip_change_handler`).
- Pemeriksaan `globals().get(...)` (cek fitur di namespace bersama) dihapus karena fiturnya selalu ada.
- `dashboard.html`, `assets/app.js`, dan modul `/dashboard/*` digantikan aplikasi React di `frontend/`.

Urutan pendaftaran endpoint dibandingkan otomatis dengan V62: tidak ada pasangan path yang urutan pencocokannya berubah.

## Peta berkas

| Bagian lama (`backend/sections/`) | Baris | Modul baru (logika) | Router (endpoint) |
|---|---|---|---|
| `01_dasar.py` | 1–61 | `app.core.config` | — |
| `01_dasar.py` | 87–akhir | `app.core.database` | — |
| `02_akun_akses.py` | 1–676 | `app.domains.auth.service` | `app.domains.auth.router` |
| `02_akun_akses.py` | 677–741 | `app.domains.notifications.service` | `app.domains.notifications.router` |
| `02_akun_akses.py` | 742–943 | `app.domains.auth.credentials` | `app.domains.auth.router` |
| `02_akun_akses.py` | 944–1166 | `app.domains.account.service` | `app.domains.account.router` |
| `02_akun_akses.py` | 1167–1525 | `app.domains.users.service` | `app.domains.users.router` |
| `02_akun_akses.py` | 1526–1686 | `app.domains.registration.service` | `app.domains.registration.router` |
| `02_akun_akses.py` | 1687–akhir | `app.domains.audit.service` | `app.domains.audit.router` |
| `03_karyawan.py` | 1–190 | `app.domains.employees.records` | `app.domains.employees.router` |
| `03_karyawan.py` | 191–591 | `app.domains.projects.module_store` | `app.domains.projects.router` |
| `03_karyawan.py` | 592–685 | `app.domains.projects.absensi_reader` | `app.domains.projects.router` |
| `03_karyawan.py` | 686–755 | `app.core.files` | — |
| `03_karyawan.py` | 756–akhir | `app.domains.employees.profile` | `app.domains.employees.router` |
| `04_bpjs_pkhl_pkwt.py` | 1–469 | `app.domains.documents.common` | `app.domains.documents.router` |
| `04_bpjs_pkhl_pkwt.py` | 470–742 | `app.domains.bpjs.service` | `app.domains.bpjs.router` |
| `04_bpjs_pkhl_pkwt.py` | 743–887 | `app.domains.pkhl.service` | `app.domains.pkhl.router` |
| `04_bpjs_pkhl_pkwt.py` | 888–1176 | `app.domains.pkwt.service` | `app.domains.pkwt.router` |
| `04_bpjs_pkhl_pkwt.py` | 1177–1345 | `app.domains.documents.bulk_import` | `app.domains.documents.router` |
| `04_bpjs_pkhl_pkwt.py` | 1346–1610 | `app.domains.documents.reader` | `app.domains.documents.router` |
| `04_bpjs_pkhl_pkwt.py` | 1611–akhir | `app.domains.documents.dedupe` | `app.domains.documents.router` |
| `05_ekspor_impor_master.py` | 1–245 | `app.domains.exports.service` | `app.domains.exports.router` |
| `05_ekspor_impor_master.py` | 246–678 | `app.domains.employees.service` | `app.domains.employees.router` |
| `05_ekspor_impor_master.py` | 679–820 | `app.domains.employees.bulk_import` | `app.domains.employees.router` |
| `05_ekspor_impor_master.py` | 821–950 | `app.domains.pkhl.documents` | `app.domains.pkhl.router` |
| `05_ekspor_impor_master.py` | 951–akhir | `app.domains.employees.reviews` | `app.domains.employees.router` |
| `06_ringkasan_peringatan.py` | 1–akhir | `app.domains.overview.service` | `app.domains.overview.router` |
| `07_persetujuan.py` | 1–322 | `app.domains.approvals.service` | `app.domains.approvals.router` |
| `07_persetujuan.py` | 323–348 | `app.domains.notifications.inbox` | `app.domains.notifications.router` |
| `07_persetujuan.py` | 349–356 | `app.bootstrap` | — |
| `07_persetujuan.py` | 357–akhir | `app.domains.system.service` | `app.domains.system.router` |
| `08_gw_ekspor.py` | 1–akhir | `app.domains.gateway.export` | `app.domains.gateway.router` |
| `09_cadangan_ringkasan_harian.py` | 1–152 | `app.domains.backup.service` | `app.domains.backup.router` |
| `09_cadangan_ringkasan_harian.py` | 153–349 | `app.domains.digest.service` | `app.domains.digest.router` |
| `09_cadangan_ringkasan_harian.py` | 350–401 | `app.tasks.scheduler` | — |
| `09_cadangan_ringkasan_harian.py` | 402–akhir | `app.domains.backup.service` | `app.domains.backup.router` |
| `10_modul_peringatan_gambar.py` | 1–118 | `app.domains.projects.alerts` | `app.domains.projects.router` |
| `10_modul_peringatan_gambar.py` | 119–akhir | `app.domains.projects.module_files` | `app.domains.projects.router` |
| `11_templat_kontrak.py` | 1–akhir | `app.domains.contracts.service` | `app.domains.contracts.router` |
| `12_invoice.py` | 1–akhir | `app.domains.invoices.service` | `app.domains.invoices.router` |
| `13_laporan_rekening_penempatan.py` | 1–akhir | `app.domains.reports.service` | `app.domains.reports.router` |
| `14_proyek_per_baris.py` | 1–23 | `app.domains.system.migrations` | `app.domains.system.router` |
| `14_proyek_per_baris.py` | 24–261 | `app.domains.projects.scm_state` | `app.domains.projects.router` |
| `14_proyek_per_baris.py` | 262–298 | `app.domains.overview.attendance_trend` | `app.domains.overview.router` |
| `14_proyek_per_baris.py` | 299–384 | `app.domains.backup.restore` | `app.domains.backup.router` |
| `14_proyek_per_baris.py` | 385–444 | `app.domains.projects.xlsx` | `app.domains.projects.router` |
| `14_proyek_per_baris.py` | 445–493 | `app.domains.search.service` | `app.domains.search.router` |
| `14_proyek_per_baris.py` | 494–akhir | `app.domains.overview.alerts_builder` | `app.domains.overview.router` |
| `15_jobs.py` | 1–akhir | `app.domains.jobs.service` | `app.domains.jobs.router` |
| `16_pkhl_zip.py` | 1–akhir | `app.domains.pkhl.zip_import` | `app.domains.pkhl.router` |
| `17_retensi_pkhl.py` | 1–akhir | `app.domains.pkhl.retention` | `app.domains.pkhl.router` |
| `18_gw_memo.py` | 1–akhir | `app.domains.gateway.memo` | `app.domains.gateway.router` |
| `19_gw_impor_harian.py` | 1–akhir | `app.domains.gateway.daily_import` | `app.domains.gateway.router` |
| `20_template_ekspor.py` | 1–akhir | `app.domains.export_templates.service` | `app.domains.export_templates.router` |
| `21_absensi_ocr.py` | 1–akhir | `app.domains.absensi_ocr.service` | `app.domains.absensi_ocr.router` |
| `22_absen_wa.py` | 1–akhir | `app.domains.absen_wa.service` | `app.domains.absen_wa.router` |

| Modul pembantu lama (`backend/*.py`) | Lokasi baru |
|---|---|
| `dbcompat.py` | `app.core.dbcompat` |
| `migrations.py` | `app.core.migrations` |
| `jobs.py` | `app.core.jobs` |
| `xlsx_service.py` | `app.core.xlsx` |
| `project_store.py` | `app.domains.projects.store` |
| `contract_reader.py` | `app.domains.documents.contract_reader` |
| `contract_templates.py` | `app.domains.contracts.templates` |
| `pkhl_zip.py` | `app.domains.pkhl.zip_reader` |
| `gw_export.py` | `app.domains.gateway.attendance_export` |
| `gw_memo.py` | `app.domains.gateway.memo_reader` |
| `gw_daily_import.py` | `app.domains.gateway.daily_parser` |
| `export_render.py` | `app.domains.export_templates.render` |
| `export_schema.py` | `app.domains.export_templates.schema` |
| `export_presets.py` | `app.domains.export_templates.presets` |
| `scm_export.py` | `app.domains.export_templates.scm_export` |
| `absensi_ocr.py` | `app.domains.absensi_ocr.engine` |
| `absensi_ocr_store.py` | `app.domains.absensi_ocr.store` |
| `absen_wa.py` | `app.domains.absen_wa.matching` |
| `absen_wa_store.py` | `app.domains.absen_wa.store` |
| `pg_backup.py` | `app.domains.backup.pg_backup` |
| `dashboard.py` | (dihapus — tampilan kini React; versi di `app.core.version`) |

## Frontend

| V62 | 2.0 |
|---|---|
| `backend/dashboard.html` + `assets/app.js` (± 8.300 baris JavaScript satu berkas) | `frontend/src/` — React + TypeScript per domain |
| Login, daftar, aktivasi, pemulihan | `features/auth` |
| Ringkasan, Peringatan | `features/overview`, `features/alerts` |
| Master Data Karyawan (folder site, form, detail, riwayat, pindah massal) | `features/employees` |
| Nomor BPJS, PKWT, PKHL (+ impor Excel, impor ZIP PKHL) | `features/bpjs`, `features/contracts`, `features/pkwt`, `features/pkhl`, `features/imports` |
| Persetujuan | `features/approvals` |
| Pengguna & Akses (akun, matriks hak akses, peran) | `features/users` |
| Log Aktivitas | `features/audit` |
| Profil & Akun (2FA, sesi, ringkasan harian) | `features/account` |
| Cari (Ctrl+K), notifikasi, status simpan | `features/search`, `features/notifications`, `shared/api/saveState.ts` |
| `modules/gw`, `modules/scm`, `assets/v59*.js`, `v60-ocr.js`, `v62-wa.js` | `frontend/public/legacy/` (dipasang oleh `features/projects`) |
| `assets/ds-v46.css`, `v59.css` | `frontend/src/styles/` |
| `tests/js/*.test.js` | `frontend/tests/legacy/*.test.cjs` |
