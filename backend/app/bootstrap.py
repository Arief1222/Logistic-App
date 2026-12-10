"""Urutan persiapan saat server mulai: folder data, skema & migrasi database, pembersihan awal.

Sebelumnya dijalankan sebagai efek samping impor tiap bagian; sekarang eksplisit dan berurutan.
"""
from __future__ import annotations

import logging

from app.core import migrations as _migrations
from app.core.config import DATA_DIR, PKHL_DIR, UPLOAD_DIR
from app.core.database import db, init_db
from app.domains.audit.service import archive_old_audit
from app.domains.auth.service import init_auth_db
from app.domains.backup.service import BACKUP_DIR, init_db_v57
from app.domains.contracts.service import TEMPLATE_DIR, init_db_v57c
from app.domains.employees.records import init_db_v54, init_db_v56
from app.domains.export_templates.service import seed_export_templates
from app.domains.invoices.service import init_db_v57d
from app.domains.jobs.service import JOBS
from app.domains.pkhl.service import purge_deleted_pkhl_files
from app.domains.pkhl.zip_import import PKHL_ATTACH_DIR, PKHL_STAGING_DIR
from app.domains.projects.alerts import MODULE_FILES_DIR, init_db_v57b
from app.domains.reports.service import init_db_v57e


def run_startup() -> None:
    # dari app.core.config (sebelumnya 01_dasar)
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)

    # dari app.core.config (sebelumnya 01_dasar)
    PKHL_DIR.mkdir(parents=True, exist_ok=True)

    # dari app.core.database (sebelumnya 01_dasar)
    init_db()

    # dari app.domains.auth.credentials (sebelumnya 02_akun_akses)
    init_auth_db()

    # dari app.domains.employees.records (sebelumnya 03_karyawan)
    init_db_v54()

    # dari app.domains.employees.records (sebelumnya 03_karyawan)
    init_db_v56()

    # dari app.domains.pkhl.service (sebelumnya 04_bpjs_pkhl_pkwt)
    try:
        purge_deleted_pkhl_files()
    except Exception:
        logging.getLogger("shelter").exception("Gagal membersihkan file PKHL/PKWT yang sudah dihapus")

    # dari app.domains.audit.startup (sebelumnya 07_persetujuan)
    # Arsip log otomatis saat server mulai (log lebih tua dari AUDIT_RETENTION_DAYS dipindah ke data/audit-archive).
    try:
        with db() as _conn:
            archive_old_audit(_conn)
    except Exception:
        logging.getLogger("shelter").exception("Gagal mengarsipkan log aktivitas lama")

    # dari app.domains.backup.service (sebelumnya 09_cadangan_ringkasan_harian)
    BACKUP_DIR.mkdir(parents=True, exist_ok=True)

    # dari app.domains.backup.service (sebelumnya 09_cadangan_ringkasan_harian)
    init_db_v57()

    # dari app.domains.projects.alerts (sebelumnya 10_modul_peringatan_gambar)
    init_db_v57b()

    # dari app.domains.projects.alerts (sebelumnya 10_modul_peringatan_gambar)
    MODULE_FILES_DIR.mkdir(parents=True, exist_ok=True)

    # dari app.domains.contracts.service (sebelumnya 11_templat_kontrak)
    TEMPLATE_DIR.mkdir(parents=True, exist_ok=True)

    # dari app.domains.contracts.service (sebelumnya 11_templat_kontrak)
    init_db_v57c()

    # dari app.domains.invoices.service (sebelumnya 12_invoice)
    init_db_v57d()

    # dari app.domains.reports.service (sebelumnya 13_laporan_rekening_penempatan)
    init_db_v57e()

    # dari app.domains.system.migrations (sebelumnya 14_proyek_per_baris)
    _migrations.run_migrations(db, {"data_dir": DATA_DIR, "upload_dir": UPLOAD_DIR})

    # dari app.domains.jobs.service (sebelumnya 15_jobs)
    try:
        _n_interrupted = JOBS.mark_interrupted()
        if _n_interrupted:
            logging.getLogger("shelter").warning("%s job ditandai gagal karena server dimulai ulang", _n_interrupted)
    except Exception:
        logging.getLogger("shelter").exception("Gagal menandai job yang terputus")

    # dari app.domains.pkhl.zip_import (sebelumnya 16_pkhl_zip)
    PKHL_STAGING_DIR.mkdir(parents=True, exist_ok=True)

    # dari app.domains.pkhl.zip_import (sebelumnya 16_pkhl_zip)
    PKHL_ATTACH_DIR.mkdir(parents=True, exist_ok=True)

    # dari app.domains.export_templates.service (sebelumnya 20_template_ekspor)
    seed_export_templates()
