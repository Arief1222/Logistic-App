"""Koneksi database (PostgreSQL lewat dbcompat) dan skema dasar tabel karyawan & dokumen."""
from __future__ import annotations

import re
from datetime import datetime, timezone

from app.core import dbcompat as dbapi


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def db() -> dbapi.Connection:
    """V61: koneksi PostgreSQL dari pool (lihat dbcompat.py). Pakai selalu dengan `with db() as conn:`."""
    return dbapi.connect()

def init_db() -> None:
    with db() as conn:
        dbapi.install_helpers(conn)
        conn.execute("""CREATE TABLE IF NOT EXISTS employees (
            id TEXT PRIMARY KEY,
            employee_name TEXT NOT NULL,
            company_name TEXT NOT NULL DEFAULT '',
            normalized_name TEXT NOT NULL,
            normalized_company TEXT NOT NULL DEFAULT '',
            is_active INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN (0,1)),
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )""")
        employee_columns = {row["name"] for row in conn.execute("PRAGMA table_info(employees)").fetchall()}
        if "employment_type" not in employee_columns:
            # Legacy employees are left unclassified; do not guess Reguler/PHL.
            conn.execute("ALTER TABLE employees ADD COLUMN employment_type TEXT NOT NULL DEFAULT 'Belum ditentukan'")
        conn.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_employees_identity ON employees(normalized_name, normalized_company)")
        # Additive employee master profile fields. Existing employee and attendance rows are preserved.
        profile_columns = {row["name"] for row in conn.execute("PRAGMA table_info(employees)").fetchall()}
        for column, declaration in {
            "nik": "TEXT NOT NULL DEFAULT ''",
            "phone_number": "TEXT NOT NULL DEFAULT ''",
            "address": "TEXT NOT NULL DEFAULT ''",
            "date_of_birth": "TEXT NOT NULL DEFAULT ''",
            "bank_name": "TEXT NOT NULL DEFAULT ''",
            "bank_account_number": "TEXT NOT NULL DEFAULT ''",
            "bank_account_holder": "TEXT NOT NULL DEFAULT ''",
            "bpjs_number": "TEXT NOT NULL DEFAULT ''",
        }.items():
            if column not in profile_columns:
                conn.execute(f"ALTER TABLE employees ADD COLUMN {column} {declaration}")
        if "site_name" not in profile_columns:
            conn.execute("ALTER TABLE employees ADD COLUMN site_name TEXT NOT NULL DEFAULT ''")
        # V49: penanda "perlu pengecekan" untuk halaman BPJS dan PKHL (tidak mengubah data karyawan lain).
        for column, declaration in {
            "bpjs_check": "INTEGER NOT NULL DEFAULT 0", "bpjs_check_note": "TEXT NOT NULL DEFAULT ''", "bpjs_check_at": "TEXT NOT NULL DEFAULT ''",
            "pkhl_check": "INTEGER NOT NULL DEFAULT 0", "pkhl_check_note": "TEXT NOT NULL DEFAULT ''", "pkhl_check_at": "TEXT NOT NULL DEFAULT ''",
            "pkwt_check": "INTEGER NOT NULL DEFAULT 0", "pkwt_check_note": "TEXT NOT NULL DEFAULT ''", "pkwt_check_at": "TEXT NOT NULL DEFAULT ''",
        }.items():
            if column not in profile_columns:
                conn.execute(f"ALTER TABLE employees ADD COLUMN {column} {declaration}")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_employees_active ON employees(is_active, employee_name)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_employees_site ON employees(site_name, is_active)")
        # Central site folders for Master Data. Existing employee records remain unassigned
        # until an administrator places them in the correct folder.
        conn.execute("""CREATE TABLE IF NOT EXISTS employee_sites (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            normalized_name TEXT NOT NULL UNIQUE,
            created_at TEXT NOT NULL
        )""")
        for site_name in ("GW SEA", "GW SUB", "Nabati Surabaya", "Nabati Malang", "Leno", "Snackita", "BYD", "Wankai", "Advance", "Langgeng", "Qibang", "Aucma"):
            normalized_site = re.sub(r"\s+", " ", site_name.strip()).casefold()
            conn.execute("INSERT OR IGNORE INTO employee_sites(name, normalized_name, created_at) VALUES(?,?,?)", (site_name, normalized_site, utc_now()))
        # PKHL employment agreements: multiple PDF versions per employee are retained.
        conn.execute("""CREATE TABLE IF NOT EXISTS pkhl_documents (
            id TEXT PRIMARY KEY,
            employee_id TEXT NOT NULL,
            contract_number TEXT NOT NULL DEFAULT '',
            original_name TEXT NOT NULL,
            stored_name TEXT NOT NULL UNIQUE,
            size_bytes INTEGER NOT NULL,
            sha256 TEXT NOT NULL,
            valid_from TEXT NOT NULL DEFAULT '',
            valid_until TEXT NOT NULL DEFAULT '',
            notes TEXT NOT NULL DEFAULT '',
            is_deleted INTEGER NOT NULL DEFAULT 0 CHECK(is_deleted IN (0,1)),
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            FOREIGN KEY(employee_id) REFERENCES employees(id)
        )""")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_pkhl_employee ON pkhl_documents(employee_id, is_deleted, created_at)")
        # PKWT: satu tautan PDF aktif per NIK/karyawan; impor massal dapat diperbarui kapan saja.
        conn.execute("""CREATE TABLE IF NOT EXISTS pkwt_documents (
            id TEXT PRIMARY KEY,
            employee_id TEXT NOT NULL UNIQUE,
            link_url TEXT NOT NULL,
            contract_number TEXT NOT NULL DEFAULT '',
            source_file TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            FOREIGN KEY(employee_id) REFERENCES employees(id)
        )""")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_pkwt_employee ON pkwt_documents(employee_id)")
        # V50: data hasil impor yang NIK-nya tidak punya karyawan yang cocok (PKWT/PKHL/BPJS) disimpan untuk halaman Pengecekan.
        conn.execute("""CREATE TABLE IF NOT EXISTS import_orphans (
            id TEXT PRIMARY KEY,
            scope TEXT NOT NULL,
            nik TEXT NOT NULL,
            value TEXT NOT NULL DEFAULT '',
            source_file TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            UNIQUE(scope, nik)
        )""")
        # V51: catat kapan baris "data tanpa karyawan" terakhir diubah (edit NIK / nilai dari halaman Pengecekan).
        orphan_cols = {r["name"] for r in conn.execute("PRAGMA table_info(import_orphans)").fetchall()}
        if "updated_at" not in orphan_cols:
            conn.execute("ALTER TABLE import_orphans ADD COLUMN updated_at TEXT NOT NULL DEFAULT ''")
        # V47: PKHL boleh berupa tautan (Google Drive) selain PDF.
        pkhl_cols = {r["name"] for r in conn.execute("PRAGMA table_info(pkhl_documents)").fetchall()}
        if "link_url" not in pkhl_cols:
            conn.execute("ALTER TABLE pkhl_documents ADD COLUMN link_url TEXT NOT NULL DEFAULT ''")
        # V47: status karyawan Aktif / Resign / Blacklist menggantikan "nonaktif". is_active tetap dipakai (aktif=1).
        emp_cols = {r["name"] for r in conn.execute("PRAGMA table_info(employees)").fetchall()}
        if "employment_status" not in emp_cols:
            conn.execute("ALTER TABLE employees ADD COLUMN employment_status TEXT NOT NULL DEFAULT 'aktif'")
            conn.execute("ALTER TABLE employees ADD COLUMN status_note TEXT NOT NULL DEFAULT ''")
            conn.execute("ALTER TABLE employees ADD COLUMN status_changed_at TEXT NOT NULL DEFAULT ''")
            conn.execute("UPDATE employees SET employment_status='resign', status_note='Status nonaktif dari versi sebelumnya', status_changed_at=updated_at WHERE is_active=0")
        conn.execute("""CREATE TABLE IF NOT EXISTS employee_reviews (
            id TEXT PRIMARY KEY,
            kind TEXT NOT NULL,
            employee_id TEXT NOT NULL DEFAULT '',
            source TEXT NOT NULL DEFAULT '',
            payload_json TEXT NOT NULL DEFAULT '{}',
            reason TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
            requested_by TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            decided_at TEXT NOT NULL DEFAULT '',
            decided_by TEXT NOT NULL DEFAULT '',
            decision_note TEXT NOT NULL DEFAULT ''
        )""")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_employee_reviews_status ON employee_reviews(status, created_at)")
        # PKHL denotes the employment agreement document, not a worker position.
        conn.execute("UPDATE employees SET employment_type='PHL' WHERE employment_type='PKHL'")
        # Shared key/value documents for the two legacy modules. JNT values are already
        # AES-GCM encrypted in the browser; Absensi/Salary documents are JSON protected by API auth.
        conn.execute("""CREATE TABLE IF NOT EXISTS module_store (
            module TEXT NOT NULL,
            doc_id TEXT NOT NULL,
            payload_json TEXT NOT NULL,
            revision INTEGER NOT NULL DEFAULT 1,
            updated_at TEXT NOT NULL,
            PRIMARY KEY(module, doc_id)
        )""")

# Doc id modul memakai "~" untuk potongan data master (mis. "sub_master--all~1").
MODULE_DOC_ID_RE = r"[A-Za-z0-9_.~-]{1,120}"
