"""Nomor BPJS: validasi KPJ, riwayat nomor, status kepesertaan, pengingat, impor KPJ."""
from __future__ import annotations

import re
from datetime import datetime, timedelta
from io import BytesIO
from typing import Any

from fastapi import HTTPException
from openpyxl import load_workbook

from app.core import dbcompat as dbapi
from app.core.database import db, utc_now
from app.domains.auth.service import _now, _wib_tz, require_employee_scope, site_allowed, site_scope_clause, write_audit
from app.domains.documents.common import clear_import_orphans, record_import_orphans
from app.domains.employees.profile import kpj_problem, mask_employee, validate_kpj
from app.domains.employees.records import BPJS_REMIND_DAYS, record_history


# ---------------------------------------------------------------------------
# BPJS (V54: menu sendiri, validasi KPJ, riwayat nomor, status kepesertaan, pengingat)
# ---------------------------------------------------------------------------
def _set_bpjs(conn: dbapi.Connection, actor: dict[str, Any] | None, emp: Any, kpj: str, note: str = "") -> bool:
    old = emp["bpjs_number"] or ""
    if old == kpj:
        return False
    now = utc_now()
    status = "aktif" if kpj else ""
    conn.execute("UPDATE employees SET bpjs_number=?, bpjs_status=?, bpjs_status_at=?, updated_at=? WHERE id=?",
                 (kpj, status, now if kpj else "", now, emp["id"]))
    record_history(conn, emp["id"], actor, "bpjs_number", {"bpjs_number": [old, kpj]}, note)
    return True


def _bpjs_reminders(conn: dbapi.Connection, actor: dict[str, Any] | None, days: int = BPJS_REMIND_DAYS) -> dict[str, list[dict[str, Any]]]:
    sc, sp = site_scope_clause(actor)
    scope = f" AND {sc}" if sc else ""
    cutoff_date = (datetime.now(_wib_tz()) - timedelta(days=days)).strftime("%Y-%m-%d")
    cutoff_iso = (_now() - timedelta(days=days)).isoformat()
    cols = "e.id, e.employee_name, e.nik, e.company_name, e.site_name, e.employment_type, e.employment_status, e.phone_number, e.bpjs_number, e.bpjs_status, e.join_date, e.created_at, e.status_changed_at"
    no_bpjs = [dict(r) for r in conn.execute(f"""SELECT {cols} FROM employees e WHERE e.employment_status='aktif' AND TRIM(e.bpjs_number)=''
        AND ((e.join_date<>'' AND e.join_date<=?) OR (e.join_date='' AND e.created_at<=?)){scope} ORDER BY e.employee_name""",
        (cutoff_date, cutoff_iso, *sp)).fetchall()]
    to_deactivate = [dict(r) for r in conn.execute(f"""SELECT {cols} FROM employees e WHERE e.employment_status IN ('resign','blacklist')
        AND TRIM(e.bpjs_number)<>'' AND e.bpjs_status<>'nonaktif'{scope} ORDER BY e.status_changed_at DESC""", sp).fetchall()]
    for lst in (no_bpjs, to_deactivate):
        for e in lst:
            mask_employee(e)
    return {"no_bpjs": no_bpjs, "to_deactivate": to_deactivate}


def _employee_in_scope(conn: dbapi.Connection, actor: dict[str, Any] | None, employee_id: str) -> dbapi.Row:
    emp = conn.execute("SELECT * FROM employees WHERE id=?", (employee_id,)).fetchone()
    require_employee_scope(actor, emp)
    return emp


def _xlsx_rows(raw: bytes, sheet: str, required: dict[str, str], optional: dict[str, str] | None = None) -> tuple[list[dict[str, Any]], int]:
    """Baca sheet Excel menjadi daftar dict menurut judul kolom (tidak peka huruf besar/kecil). Kembalikan (baris, nomor baris kosong dilewati)."""
    try:
        workbook = load_workbook(BytesIO(raw), read_only=True, data_only=True)
    except Exception:
        raise HTTPException(status_code=400, detail="File Excel tidak dapat dibaca. Pastikan file .xlsx valid.")
    try:
        if sheet not in workbook.sheetnames:
            raise HTTPException(status_code=400, detail=f'Sheet "{sheet}" tidak ditemukan.')
        iterator = workbook[sheet].iter_rows(values_only=True)
        headers = [str(v or "").strip().upper() for v in (next(iterator, None) or [])]
        idx: dict[str, int] = {}
        for key, head in {**required, **(optional or {})}.items():
            if head.upper() in headers:
                idx[key] = headers.index(head.upper())
        missing = [h for k, h in required.items() if k not in idx]
        if missing:
            raise HTTPException(status_code=400, detail=f'Kolom {", ".join(chr(34) + m + chr(34) for m in missing)} wajib tersedia pada sheet "{sheet}".')
        def cell_text(value: Any) -> str:
            if value is None: return ""
            if isinstance(value, datetime): return value.strftime("%Y-%m-%d")
            if isinstance(value, float) and value.is_integer(): return str(int(value))
            return str(value).strip()
        out = []
        for n, row in enumerate(iterator, start=2):
            rec = {k: cell_text(row[i] if i < len(row) else "") for k, i in idx.items()}
            if not any(rec.values()):
                continue
            rec["_row"] = n
            out.append(rec)
        return out, 0
    finally:
        workbook.close()


def _read_upload(raw: bytes, filename: str, limit_mb: int = 20) -> None:
    if not (filename or "").lower().endswith(".xlsx"):
        raise HTTPException(status_code=400, detail="File harus berformat Excel .xlsx.")
    if not raw or len(raw) > limit_mb * 1024 * 1024:
        raise HTTPException(status_code=400, detail=f"File kosong atau melebihi batas {limit_mb} MB.")


def _is_true(v: Any) -> bool:
    return str(v).lower() in ("1", "true", "yes", "on")


def plan_bpjs_import(conn: dbapi.Connection, records: list[dict[str, Any]], actor: dict[str, Any] | None = None) -> dict[str, Any]:
    """Rencana impor KPJ (pratinjau): baru / diganti / sama / NIK tidak terdaftar / NIK ganda / KPJ tidak valid / KPJ dipakai orang lain."""
    rows: list[dict[str, Any]] = []
    seen_nik: dict[str, str] = {}; conflicted: set[str] = set(); kpj_owner: dict[str, str] = {}
    valid: list[dict[str, Any]] = []
    for rec in records:
        nik, kpj_raw = rec.get("nik", ""), rec.get("kpj", "")
        base = {"row": rec.get("_row"), "nik": nik, "kpj": kpj_raw}
        if not re.fullmatch(r"\d{16}", nik):
            rows.append({**base, "action": "invalid", "reason": "NIK harus 16 digit"}); continue
        problem = kpj_problem(kpj_raw)
        if problem:
            rows.append({**base, "action": "invalid", "reason": problem}); continue
        kpj = validate_kpj(kpj_raw)
        if nik in seen_nik and seen_nik[nik] != kpj:
            conflicted.add(nik)
        seen_nik[nik] = kpj
        if kpj in kpj_owner and kpj_owner[kpj] != nik:
            rows.append({**base, "action": "conflict", "reason": f"KPJ yang sama dipakai NIK lain di file ini (baris lain)"}); continue
        kpj_owner[kpj] = nik
        valid.append({**base, "kpj": kpj})
    applied_nik: set[str] = set()
    for rec in valid:
        nik, kpj = rec["nik"], rec["kpj"]
        if nik in conflicted:
            rows.append({**rec, "action": "conflict", "reason": "NIK muncul lebih dari sekali dengan KPJ berbeda di file"}); continue
        if nik in applied_nik:
            continue
        applied_nik.add(nik)
        emps = conn.execute("SELECT * FROM employees WHERE nik=? AND nik<>''", (nik,)).fetchall()
        if not emps:
            rows.append({**rec, "action": "unmatched", "reason": "NIK tidak terdaftar di Master Data"}); continue
        if len(emps) > 1:
            rows.append({**rec, "action": "conflict", "reason": "NIK ganda di Master Data — gabungkan dulu"}); continue
        emp = emps[0]
        if actor is not None and not site_allowed(actor, emp["site_name"]):
            rows.append({**rec, "action": "unmatched", "reason": "Karyawan di luar site akun Anda"}); continue
        other = conn.execute("SELECT employee_name FROM employees WHERE bpjs_number=? AND id<>?", (kpj, emp["id"])).fetchone()
        if other:
            rows.append({**rec, "action": "conflict", "employee_id": emp["id"], "employee_name": emp["employee_name"],
                         "reason": f"KPJ sudah dipakai {other['employee_name']}"}); continue
        old = emp["bpjs_number"] or ""
        action = "unchanged" if old == kpj else ("replace" if old else "new")
        rows.append({**rec, "action": action, "employee_id": emp["id"], "employee_name": emp["employee_name"], "old": old,
                     "reason": "Nomor lama akan diganti (tersimpan di riwayat)" if action == "replace" else ""})
    summary = {a: sum(1 for r in rows if r["action"] == a) for a in ("new", "replace", "unchanged", "unmatched", "conflict", "invalid")}
    return {"rows": rows, "summary": summary}


def apply_bpjs_import(conn: dbapi.Connection, actor: dict[str, Any] | None, records: list[dict[str, Any]], filename: str) -> dict[str, Any]:
    plan = plan_bpjs_import(conn, records)
    updated = 0; orphan_rows: list[tuple[str, str]] = []; matched: list[str] = []
    for r in plan["rows"]:
        if r["action"] in ("new", "replace"):
            emp = conn.execute("SELECT * FROM employees WHERE id=?", (r["employee_id"],)).fetchone()
            if _set_bpjs(conn, actor, emp, r["kpj"], f"Impor KPJ: {filename}"):
                updated += 1
            matched.append(r["nik"])
        elif r["action"] == "unchanged":
            matched.append(r["nik"])
        elif r["action"] == "unmatched":
            orphan_rows.append((r["nik"], r["kpj"]))
    record_import_orphans(conn, "bpjs", orphan_rows, filename); clear_import_orphans(conn, "bpjs", matched)
    s = plan["summary"]
    detail = {"filename": filename, "rows_valid": len([r for r in plan["rows"] if r["action"] != "invalid"]), "updated": updated,
              "unchanged": s["unchanged"], "unmatched": s["unmatched"], "overwritten": s["replace"], "skipped": s["invalid"],
              "duplicate_conflicts": s["conflict"]}
    write_audit(conn, actor, "bpjs_kpj_imported", detail)
    return {"ok": True, **detail}


def _masked_plan(plan: dict[str, Any], value_keys: tuple[str, ...] = ()) -> dict[str, Any]:
    from app.domains.exports.service import mask_value  # impor tertunda (hindari impor melingkar)
    rows = []
    for r in plan["rows"][:2000]:
        r = dict(r); r["nik"] = mask_value(r.get("nik"))
        for k in value_keys:
            if r.get(k): r[k] = mask_value(r[k])
        rows.append(r)
    return {"rows": rows, "summary": plan["summary"], "total_rows": len(plan["rows"])}


def _bpjs_import_core(raw: bytes, filename: str, dry_run: str, actor: dict[str, Any], progress: Any = None) -> Any:
    from app.domains.approvals.service import _change_payload, submit_change_request  # impor tertunda (hindari impor melingkar)
    if progress:
        progress.stage(1, 2, "Membaca file Excel")
    records, _ = _xlsx_rows(raw, "data_upah", {"nik": "NIK", "kpj": "KPJ"})
    if not records:
        raise HTTPException(status_code=400, detail="Tidak ditemukan baris berisi NIK dan KPJ.")
    if progress:
        progress.stage(2, 2, "Mencocokkan dengan Master Data", items=len(records), unit="baris")
    with db() as conn:
        plan = plan_bpjs_import(conn, records, actor)
        if progress:
            progress.set_done(len(plan["rows"]))
        if _is_true(dry_run):
            return {"ok": True, "dry_run": True, **_masked_plan(plan, ("kpj", "old"))}
        if not any(r["action"] in ("new", "replace", "unmatched") for r in plan["rows"]):
            return {"ok": True, "nothing_to_apply": True, **plan["summary"]}
        s = plan["summary"]
        req = submit_change_request(conn, actor, "bulk_import", "bpjs", f"Impor KPJ — {filename}",
                                    f"{s['new']} baru, {s['replace']} diganti, {s['unmatched']} tidak terdaftar, {s['conflict']} konflik",
                                    {"scope": "bpjs", "filename": filename, "records": records})
    return _change_payload(req)
