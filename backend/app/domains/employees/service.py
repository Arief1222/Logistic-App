"""Master Data Karyawan: daftar, detail, tambah/ubah, gabung duplikat, pindah site."""
from __future__ import annotations

from typing import Any

from fastapi import HTTPException

from app.core import dbcompat as dbapi
from app.core.database import utc_now
from app.core.files import normalize_identity
from app.domains.auth.service import write_audit
from app.domains.employees.profile import EMPLOYEE_PROFILE_FIELDS, MASK_CHAR, SENSITIVE_EMPLOYEE_FIELDS
from app.domains.employees.records import _diff, record_history


def _drop_masked(payload: dict[str, Any]) -> dict[str, Any]:
    """Nilai yang masih berupa samaran (••••) dianggap tidak diubah — mencegah data asli tertimpa samaran."""
    return {k: v for k, v in payload.items() if not (k in SENSITIVE_EMPLOYEE_FIELDS and isinstance(v, str) and MASK_CHAR in v)}


EMPLOYEE_EDIT_FIELDS = ("employee_name", "company_name", "employment_type") + EMPLOYEE_PROFILE_FIELDS


def _apply_employee_changes(conn: dbapi.Connection, actor: dict[str, Any] | None, employee_id: str, changes: dict[str, Any],
                            note: str = "", action: str = "updated") -> dict[str, Any]:
    """Terapkan perubahan (sudah divalidasi) pada satu karyawan + riwayat + log. Dipakai langsung dan setelah persetujuan."""
    row = conn.execute("SELECT * FROM employees WHERE id=?", (employee_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Karyawan tidak ditemukan.")
    cols = {k: v for k, v in changes.items() if k in EMPLOYEE_EDIT_FIELDS}
    if "nik" in cols and cols["nik"] and conn.execute("SELECT employee_name FROM employees WHERE nik=? AND id<>?", (cols["nik"], employee_id)).fetchone():
        raise HTTPException(status_code=409, detail="NIK tersebut sudah terdaftar atas karyawan lain.")
    diff = _diff(row, cols, cols.keys())
    status = changes.get("employment_status")
    if status and status != row["employment_status"]:
        diff["employment_status"] = [row["employment_status"], status]
    if "status_note" in changes and changes["status_note"] != row["status_note"]:
        diff["status_note"] = [row["status_note"], changes["status_note"]]
    if not diff:
        return dict(row)
    sets, vals = [], []
    for k, v in cols.items():
        sets.append(f"{k}=?"); vals.append(v)
    if "employee_name" in cols:
        sets.append("normalized_name=?"); vals.append(normalize_identity(cols["employee_name"]))
    if "company_name" in cols:
        sets.append("normalized_company=?"); vals.append(normalize_identity(cols["company_name"]))
    if "bpjs_number" in diff:
        sets.append("bpjs_status=?"); vals.append("aktif" if cols["bpjs_number"] else "")
        sets.append("bpjs_status_at=?"); vals.append(utc_now())
    if status:
        sets += ["employment_status=?", "is_active=?"]; vals += [status, 1 if status == "aktif" else 0]
        if status != row["employment_status"]:
            sets.append("status_changed_at=?"); vals.append(utc_now())
    if "status_note" in changes:
        sets.append("status_note=?"); vals.append(changes["status_note"])
    sets.append("updated_at=?"); vals.append(utc_now())
    conn.execute(f"UPDATE employees SET {', '.join(sets)} WHERE id=?", [*vals, employee_id])
    record_history(conn, employee_id, actor, action, diff, note)
    shown = sorted(k if k not in ("employment_status",) else f"status:{diff[k][0]}→{diff[k][1]}" for k in diff)
    write_audit(conn, actor, "employee_updated", {"employee": cols.get("employee_name", row["employee_name"]), "fields": shown,
                **({"note": note} if note else {})}, "employee", employee_id)
    return dict(conn.execute("SELECT * FROM employees WHERE id=?", (employee_id,)).fetchone())


def _try_enable_nik_index(conn: dbapi.Connection) -> None:
    if not conn.execute("SELECT 1 FROM app_meta WHERE key='nik_unique_pending' AND value='1'").fetchone():
        return
    if conn.execute("SELECT 1 FROM employees WHERE nik<>'' GROUP BY nik HAVING COUNT(*)>1 LIMIT 1").fetchone():
        return
    conn.execute("SET CONSTRAINTS ALL IMMEDIATE")  # V61: periksa kunci tamu tertunda dulu (PostgreSQL menolak CREATE INDEX bila ada)
    conn.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_employees_nik_unique ON employees(nik) WHERE nik<>''")
    conn.execute("DELETE FROM app_meta WHERE key='nik_unique_pending'")
