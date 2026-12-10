"""Impor massal karyawan dari Excel (pratinjau + persetujuan)."""
from __future__ import annotations

import re
from io import BytesIO
from typing import Any

from fastapi import HTTPException
from openpyxl import load_workbook

from app.core import dbcompat as dbapi
from app.core.database import db
from app.domains.auth.service import actor_sites, has_access, site_allowed, write_audit
from app.domains.bpjs.service import _is_true, _xlsx_rows
from app.domains.documents.bulk_import import _norm_date_cell
from app.domains.employees.profile import kpj_problem, validate_kpj
from app.domains.projects.module_store import apply_employee_sync, persist_sync_conflicts

# ---------- V54: impor massal karyawan dari Excel (pratinjau + persetujuan) ----------
EMPLOYEE_IMPORT_COLUMNS = [("employee_name", "Nama", True), ("nik", "NIK", False), ("company_name", "Perusahaan", False),
                           ("employment_type", "Posisi", False), ("site_name", "Site", False), ("phone_number", "No HP", False),
                           ("address", "Alamat", False), ("date_of_birth", "Tanggal Lahir", False), ("join_date", "Tanggal Mulai Bekerja", False),
                           ("bank_name", "Bank", False), ("bank_account_number", "No Rekening", False),
                           ("bank_account_holder", "Pemilik Rekening", False), ("bpjs_number", "No BPJS", False)]


def _employee_records(raw: bytes, actor: dict[str, Any] | None) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    try:
        wb = load_workbook(BytesIO(raw), read_only=True, data_only=True)
        sheet = "KARYAWAN" if "KARYAWAN" in wb.sheetnames else wb.sheetnames[0]
        wb.close()
    except Exception:
        raise HTTPException(status_code=400, detail="File Excel tidak dapat dibaca. Pastikan file .xlsx valid.")
    required = {k: h for k, h, req in EMPLOYEE_IMPORT_COLUMNS if req}
    optional = {k: h for k, h, req in EMPLOYEE_IMPORT_COLUMNS if not req}
    rows, _ = _xlsx_rows(raw, sheet, required, optional)
    items, invalid = [], []
    can_bpjs = has_access(actor, "bpjs", "edit")
    for rec in rows:
        r = {k: v for k, v in rec.items() if k != "_row"}
        problems = []
        for f in ("date_of_birth", "join_date"):
            if r.get(f):
                d = _norm_date_cell(r[f])
                if d.startswith("?"):
                    problems.append(f"tanggal tidak dikenali: {r[f]}")
                r[f] = "" if d.startswith("?") else d
        nik = re.sub(r"\D", "", r.get("nik", ""))
        if r.get("nik") and len(nik) != 16:
            problems.append("NIK harus 16 digit")
        r["nik"] = nik if len(nik) == 16 else ""
        if r.get("bpjs_number"):
            if not can_bpjs:
                r["bpjs_number"] = ""; problems.append("No BPJS diabaikan (butuh akses Edit BPJS)")
            elif kpj_problem(r["bpjs_number"]):
                problems.append(kpj_problem(r["bpjs_number"])); r["bpjs_number"] = ""
            else:
                r["bpjs_number"] = validate_kpj(r["bpjs_number"])
        if actor_sites(actor) is not None and not site_allowed(actor, r.get("site_name")):
            invalid.append({"row": rec["_row"], "name": r.get("employee_name", ""), "action": "invalid", "reason": "Site di luar akses akun Anda"})
            continue
        if not r.get("employee_name"):
            invalid.append({"row": rec["_row"], "name": "", "action": "invalid", "reason": "Nama kosong"}); continue
        r["_row"] = rec["_row"]; r["_problems"] = problems
        items.append(r)
    return items, invalid


def plan_employee_import(conn: dbapi.Connection, items: list[dict[str, Any]], actor: dict[str, Any] | None) -> dict[str, Any]:
    """Jalankan sinkron di dalam transaksi lalu dibatalkan → hasil per baris tanpa menyimpan apa pun."""
    details: list[dict[str, Any]] = []
    conn.execute("SAVEPOINT plan_import")
    try:
        apply_employee_sync(conn, [{k: v for k, v in it.items() if not k.startswith("_")} for it in items], source="impor Excel (pratinjau)",
                            requested_by=(actor or {}).get("username", ""), actor=actor, details=details)
    finally:
        conn.execute("ROLLBACK TO plan_import"); conn.execute("RELEASE plan_import")
    for d, it in zip(details, items):
        d["row"] = it["_row"]
        if it["_problems"]:
            d["reason"] = "; ".join(filter(None, [d.get("reason", ""), *it["_problems"]]))
    return {"rows": details, "summary": {a: sum(1 for d in details if d["action"] == a) for a in ("create", "update", "unchanged", "conflict", "blacklist", "invalid")}}


def apply_employee_import(conn: dbapi.Connection, actor: dict[str, Any] | None, items: list[dict[str, Any]], filename: str) -> dict[str, Any]:
    clean = [{k: v for k, v in it.items() if not k.startswith("_")} for it in items]
    result = apply_employee_sync(conn, clean, source=f"impor Excel {filename}", requested_by=(actor or {}).get("username", ""), actor=actor)
    result["conflict_store"] = persist_sync_conflicts(conn, f"impor Excel {filename}", result)
    write_audit(conn, actor, "employees_imported", {"filename": filename, **{k: result.get(k, 0) for k in
                ("created", "updated", "unchanged", "skipped", "blacklist_held", "conflict_total")}})
    return result


def _employees_import_core(raw: bytes, filename: str, dry_run: str, actor: dict[str, Any], progress: Any = None) -> Any:
    from app.domains.approvals.service import _change_payload, submit_change_request  # impor tertunda (hindari impor melingkar)
    if progress:
        progress.stage(1, 2, "Membaca file Excel")
    items, invalid = _employee_records(raw, actor)
    if not items and not invalid:
        raise HTTPException(status_code=400, detail="Tidak ada baris data di sheet KARYAWAN.")
    if len(items) > 5000:
        raise HTTPException(status_code=400, detail="Maksimal 5.000 baris per impor.")
    if progress:
        progress.stage(2, 2, "Mencocokkan dengan Master Data", items=len(items), unit="baris")
    with db() as conn:
        plan = plan_employee_import(conn, items, actor)
        if progress:
            progress.set_done(len(plan["rows"]))
        plan["rows"] = sorted(plan["rows"] + invalid, key=lambda r: r.get("row") or 0)
        plan["summary"]["invalid"] = plan["summary"].get("invalid", 0) + len(invalid)
        if _is_true(dry_run):
            return {"ok": True, "dry_run": True, "rows": plan["rows"][:2000], "summary": plan["summary"], "total_rows": len(plan["rows"])}
        if not any(r["action"] in ("create", "update") for r in plan["rows"]):
            return {"ok": True, "nothing_to_apply": True, **plan["summary"]}
        s = plan["summary"]
        req = submit_change_request(conn, actor, "bulk_import", "employees", f"Impor karyawan — {filename}",
                                    f"{s['create']} baru, {s['update']} dilengkapi, {s['conflict']} konflik", {"scope": "employees", "filename": filename, "records": items})
    return _change_payload(req)
