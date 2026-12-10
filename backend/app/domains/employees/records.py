"""Skema tambahan karyawan, identitas dokumen, dan riwayat perubahan per karyawan."""
from __future__ import annotations

import json
import os
import re
import urllib.error
import urllib.parse
import urllib.request
from typing import Any

from app.core import dbcompat as dbapi
from app.core.config import UPLOAD_DIR
from app.core.database import db, utc_now
from app.domains.documents import contract_reader


# ============================================================================
# V54 — skema tambahan (aditif, data lama tidak dihapus)
# ============================================================================
def init_db_v54() -> None:
    with db() as conn:
        cols = {r["name"] for r in conn.execute("PRAGMA table_info(employees)").fetchall()}
        for column, ddl in (("join_date", "TEXT NOT NULL DEFAULT ''"), ("bpjs_status", "TEXT NOT NULL DEFAULT ''"),
                            ("bpjs_status_at", "TEXT NOT NULL DEFAULT ''")):
            if column not in cols:
                conn.execute(f"ALTER TABLE employees ADD COLUMN {column} {ddl}")
        # Dua orang berbeda boleh bernama sama di perusahaan yang sama; identitas unik adalah NIK.
        conn.execute("DROP INDEX IF EXISTS idx_employees_identity")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_employees_name ON employees(normalized_name, normalized_company)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_employees_nik ON employees(nik)")
        try:
            conn.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_employees_nik_unique ON employees(nik) WHERE nik<>''")
            conn.execute("DELETE FROM app_meta WHERE key='nik_unique_pending'")
        except dbapi.IntegrityError:
            # Data lama berisi NIK ganda: indeks unik dipasang setelah datanya digabung (menu Master Data → NIK ganda).
            conn.execute("INSERT INTO app_meta(key,value,updated_at) VALUES('nik_unique_pending','1',?) ON CONFLICT(key) DO UPDATE SET value='1'", (utc_now(),))
        conn.execute("""CREATE TABLE IF NOT EXISTS employee_history (
            id INTEGER PRIMARY KEY AUTOINCREMENT, employee_id TEXT NOT NULL, at TEXT NOT NULL,
            user_id TEXT NOT NULL DEFAULT '', username TEXT NOT NULL DEFAULT '', action TEXT NOT NULL,
            changes_json TEXT NOT NULL DEFAULT '{}', note TEXT NOT NULL DEFAULT '')""")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_employee_history ON employee_history(employee_id, id)")
        conn.execute("""CREATE TABLE IF NOT EXISTS sync_conflicts (
            id TEXT PRIMARY KEY, source TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'conflict', key TEXT NOT NULL,
            name TEXT NOT NULL DEFAULT '', company TEXT NOT NULL DEFAULT '', site TEXT NOT NULL DEFAULT '',
            reason TEXT NOT NULL DEFAULT '', detail_json TEXT NOT NULL DEFAULT '{}', status TEXT NOT NULL DEFAULT 'open',
            first_seen TEXT NOT NULL, last_seen TEXT NOT NULL, resolved_at TEXT NOT NULL DEFAULT '',
            resolved_by TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', UNIQUE(source, key))""")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_sync_conflicts_status ON sync_conflicts(status, last_seen)")
        # PKWT: beberapa kontrak (perpanjangan) per karyawan, dengan riwayat — menggantikan satu tautan per orang.
        conn.execute("""CREATE TABLE IF NOT EXISTS pkwt_contracts (
            id TEXT PRIMARY KEY, employee_id TEXT NOT NULL, contract_number TEXT NOT NULL DEFAULT '',
            start_date TEXT NOT NULL DEFAULT '', end_date TEXT NOT NULL DEFAULT '', link_url TEXT NOT NULL DEFAULT '',
            original_name TEXT NOT NULL DEFAULT '', stored_name TEXT NOT NULL DEFAULT '', size_bytes INTEGER NOT NULL DEFAULT 0,
            sha256 TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '', source TEXT NOT NULL DEFAULT '',
            compensation_amount REAL, compensation_paid_at TEXT NOT NULL DEFAULT '',
            is_deleted INTEGER NOT NULL DEFAULT 0, deleted_at TEXT NOT NULL DEFAULT '', deleted_by TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL, updated_at TEXT NOT NULL, created_by TEXT NOT NULL DEFAULT '',
            FOREIGN KEY(employee_id) REFERENCES employees(id))""")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_pkwt_contracts_emp ON pkwt_contracts(employee_id, is_deleted)")
        if not conn.execute("SELECT 1 FROM app_meta WHERE key='pkwt_contracts_migrated'").fetchone():
            for d in conn.execute("SELECT * FROM pkwt_documents").fetchall():
                conn.execute("""INSERT OR IGNORE INTO pkwt_contracts(id,employee_id,contract_number,link_url,source,notes,created_at,updated_at)
                    VALUES(?,?,?,?,?,?,?,?)""", (d["id"], d["employee_id"], d["contract_number"] or "", d["link_url"], d["source_file"] or "",
                                                 "Dipindahkan dari data PKWT versi lama", d["created_at"], d["updated_at"]))
            conn.execute("INSERT INTO app_meta(key,value,updated_at) VALUES('pkwt_contracts_migrated','1',?)", (utc_now(),))
        pcols = {r["name"] for r in conn.execute("PRAGMA table_info(pkhl_documents)").fetchall()}
        for column in ("deleted_at", "deleted_by", "purged_at", "source"):
            if column not in pcols:
                conn.execute(f"ALTER TABLE pkhl_documents ADD COLUMN {column} TEXT NOT NULL DEFAULT ''")
        (UPLOAD_DIR / "pkwt").mkdir(parents=True, exist_ok=True)


# ---------------------------------------------------------------------------
# V56 — identitas dokumen (ID file Drive), asal tanggal, status baca dokumen
# ---------------------------------------------------------------------------
DATE_SOURCES = {"manual", "excel", "auto", "ocr"}


def link_key(url: Any) -> str:
    """Kunci pembanding tautan: ID file Google Drive bila ada, selain itu host+path(+query) tanpa fragmen."""
    url = str(url or "").strip()
    if not url:
        return ""
    d = contract_reader.drive_file_id(url)
    if d:
        return "gdrive:" + d[1]
    p = urllib.parse.urlparse(url)
    return (p.hostname or "").lower() + p.path.rstrip("/") + ("?" + p.query if p.query else "")


def _num_key(v: Any) -> str:
    return re.sub(r"[\s.]", "", str(v or "")).upper()


def init_db_v56() -> None:
    with db() as conn:
        for table in ("pkwt_contracts", "pkhl_documents"):
            cols = {r["name"] for r in conn.execute(f"PRAGMA table_info({table})").fetchall()}
            for column in ("link_key", "date_source", "read_status", "read_note", "read_at"):
                if column not in cols:
                    conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} TEXT NOT NULL DEFAULT ''")
            for r in conn.execute(f"SELECT id, link_url FROM {table} WHERE link_url<>'' AND link_key=''").fetchall():
                conn.execute(f"UPDATE {table} SET link_key=? WHERE id=?", (link_key(r["link_url"]), r["id"]))
            conn.execute(f"CREATE INDEX IF NOT EXISTS idx_{table}_linkkey ON {table}(employee_id, link_key)")


def _doc_cols(scope: str) -> tuple[str, str, str]:
    return ("pkwt_contracts", "start_date", "end_date") if scope == "pkwt" else ("pkhl_documents", "valid_from", "valid_until")


def _find_same_doc(conn: dbapi.Connection, scope: str, emp_id: str, *, key: str = "", sha: str = "", number: str = "") -> dict[str, Any] | None:
    """Dokumen yang sama milik karyawan ini: tautan ke file yang sama, PDF identik, atau nomor perjanjian sama."""
    table, _, _ = _doc_cols(scope)
    rows = [dict(r) for r in conn.execute(f"SELECT * FROM {table} WHERE employee_id=? AND is_deleted=0 ORDER BY created_at", (emp_id,)).fetchall()]
    if key:
        hit = next((r for r in rows if r.get("link_key") == key), None)
        if hit:
            return hit
    if sha:
        hit = next((r for r in rows if r.get("sha256") == sha), None)
        if hit:
            return hit
    nk = _num_key(number)
    if nk:
        return next((r for r in rows if r["contract_number"] and _num_key(r["contract_number"]) == nk), None)
    return None


def _merge_fill(same: dict[str, Any], scope: str, number: str, start: str, end: str) -> tuple[dict[str, str], bool]:
    """Kolom kosong yang bisa dilengkapi + apakah tanggal baru bertentangan dengan tanggal tersimpan."""
    _, cs, ce = _doc_cols(scope)
    fill: dict[str, str] = {}
    if number and not same["contract_number"]:
        fill["contract_number"] = number
    if start and not same[cs]:
        fill[cs] = start
    if end and not same[ce]:
        fill[ce] = end
    conflict = bool((start and same[cs] and start != same[cs]) or (end and same[ce] and end != same[ce]))
    return ({} if conflict else fill), conflict


def _set_doc_meta(conn: dbapi.Connection, scope: str, doc_id: str, **meta: str) -> None:
    table, _, _ = _doc_cols(scope)
    meta = {k: v for k, v in meta.items() if v is not None}
    if meta:
        conn.execute(f"UPDATE {table} SET {', '.join(f'{k}=?' for k in meta)} WHERE id=?", [*meta.values(), doc_id])


def _merge_into(conn: dbapi.Connection, scope: str, actor: dict[str, Any] | None, same: dict[str, Any], *, number: str, start: str, end: str,
                date_source: str, read_status: str, read_note: str, source: str) -> bool:
    from app.domains.employees.profile import validate_period  # impor tertunda (hindari impor melingkar)
    table, cs, ce = _doc_cols(scope)
    fill, _ = _merge_fill(same, scope, number.strip()[:100], start, end)
    if not fill:
        return False
    s2, e2 = validate_period(fill.get(cs, same[cs]), fill.get(ce, same[ce]))
    fill[cs], fill[ce] = s2, e2
    changes = _diff(same, fill, fill.keys())
    if not changes:
        return False
    meta = {}
    if cs in changes or ce in changes:
        meta = {"date_source": date_source if date_source in DATE_SOURCES else "manual", "read_status": read_status, "read_note": read_note[:300],
                "read_at": utc_now() if read_status else ""}
    conn.execute(f"UPDATE {table} SET {', '.join(f'{k}=?' for k in fill)}, updated_at=? WHERE id=?", [*fill.values(), utc_now(), same["id"]])
    _set_doc_meta(conn, scope, same["id"], **meta)
    record_history(conn, same["employee_id"], actor, f"{scope}_completed", changes, source)
    return True
PKWT_DIR = UPLOAD_DIR / "pkwt"
PKHL_PURGE_DAYS = max(0, int(os.getenv("PKHL_PURGE_DAYS", "90")))
CONTRACT_REMIND_DAYS = max(1, int(os.getenv("CONTRACT_REMIND_DAYS", "30")))
BPJS_KPJ_DIGITS = max(0, int(os.getenv("BPJS_KPJ_DIGITS", "11")))
BPJS_REMIND_DAYS = max(1, int(os.getenv("BPJS_REMIND_DAYS", "30")))
MODULE_KEY_SECRET = os.getenv("MODULE_KEY_SECRET", "").strip()


# ---------- V54: riwayat perubahan per karyawan ----------
def record_history(conn: dbapi.Connection, employee_id: str, actor: dict[str, Any] | None, action: str,
                   changes: dict[str, Any] | None = None, note: str = "") -> None:
    actor = actor or {}
    conn.execute("INSERT INTO employee_history(employee_id,at,user_id,username,action,changes_json,note) VALUES(?,?,?,?,?,?,?)",
                 (employee_id, utc_now(), actor.get("id", "") or "", actor.get("username", "") or "", action,
                  json.dumps(changes or {}, ensure_ascii=False, default=str)[:20000], str(note or "")[:500]))


def _diff(old: Any, new: dict[str, Any], fields: Any) -> dict[str, list[Any]]:
    out = {}
    for f in fields:
        o = (old[f] if old is not None and f in old.keys() else "") if not isinstance(old, dict) else old.get(f, "")
        n = new.get(f, o)
        if str(o if o is not None else "") != str(n if n is not None else ""):
            out[f] = [o, n]
    return out
