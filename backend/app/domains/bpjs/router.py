"""Endpoint HTTP domain bpjs. Logika ada di modul service domain ini."""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from starlette.concurrency import run_in_threadpool

from app.core.database import db, utc_now
from app.core.files import safe_filename
from app.domains.approvals.service import _payload_response
from app.domains.auth.service import auth, principal_of, write_audit
from app.domains.bpjs.service import _bpjs_import_core, _bpjs_reminders, _employee_in_scope, _is_true, _read_upload, _set_bpjs
from app.domains.documents.common import _last_import, _mask_person, _overview_filters, _site_options
from app.domains.employees.profile import kpj_problem, validate_kpj
from app.domains.employees.records import BPJS_KPJ_DIGITS, BPJS_REMIND_DAYS, record_history
from app.domains.exports.service import mask_value
from app.domains.jobs.service import start_job

router = APIRouter()

@router.get("/api/v1/bpjs", dependencies=[Depends(auth)])
def list_bpjs_overview(q: str | None = None, status: str = "all", emp_status: str = "aktif", site: str | None = None, check: bool = False,
                       request: Request = None):
    """Daftar karyawan (semua jenis) beserta kelengkapan nomor BPJS. status=filled|empty|all menyaring kelengkapan."""
    actor = principal_of(request) or {}
    where, params = _overview_filters("bpjs", q, emp_status, site, check, actor)
    with db() as conn:
        rows = [dict(r) for r in conn.execute(f"""SELECT e.id, e.employee_name, e.nik, e.company_name, e.site_name, e.employment_type, e.employment_status,
            e.phone_number, e.bpjs_number, e.bpjs_status, e.bpjs_status_at, e.updated_at, e.bpjs_check, e.bpjs_check_note FROM employees e{where}
            ORDER BY e.employee_name COLLATE NOCASE""", params).fetchall()]
        options = _site_options(conn, "bpjs", emp_status, actor); last_import = _last_import(conn, "bpjs")
        reminders = _bpjs_reminders(conn, actor)
        dup_kpj = {r["bpjs_number"] for r in conn.execute("SELECT bpjs_number FROM employees WHERE TRIM(bpjs_number)<>'' GROUP BY bpjs_number HAVING COUNT(*)>1")}
    for r in rows:
        r["has_data"] = bool((r["bpjs_number"] or "").strip())
        r["kpj_problem"] = kpj_problem(r["bpjs_number"]) if r["has_data"] else ""
        r["kpj_shared"] = r["bpjs_number"] in dup_kpj
    total = rows
    items = [r for r in rows if (status == "filled" and r["has_data"]) or (status == "empty" and not r["has_data"]) or status not in ("filled", "empty")]
    for r in items: _mask_person(r)
    stamps = [r["updated_at"] for r in total if r["has_data"] and r["updated_at"]]
    return {"items": items, "total": len(total), "matched": sum(1 for r in total if r["has_data"]), "missing": sum(1 for r in total if not r["has_data"]),
            "need_check": sum(1 for r in total if r["bpjs_check"]), "invalid": sum(1 for r in total if r["kpj_problem"]),
            "shared": sum(1 for r in total if r["kpj_shared"]), "last_updated": max(stamps) if stamps else None, "last_import": last_import,
            "reminders": {k: len(v) for k, v in reminders.items()}, "kpj_digits": BPJS_KPJ_DIGITS, **options}


@router.get("/api/v1/bpjs/reminders", dependencies=[Depends(auth)])
def bpjs_reminders(days: int = BPJS_REMIND_DAYS, request: Request = None):
    """Pengingat BPJS: (1) karyawan aktif tanpa BPJS lebih dari N hari sejak mulai bekerja/didaftarkan,
    (2) karyawan Resign/Blacklist yang nomor BPJS-nya belum ditandai nonaktif."""
    with db() as conn:
        data = _bpjs_reminders(conn, principal_of(request), max(1, min(int(days or BPJS_REMIND_DAYS), 365)))
    return {**data, "days": days}


@router.put("/api/v1/bpjs/{employee_id}", dependencies=[Depends(auth)])
def set_bpjs_number(employee_id: str, payload: dict[str, Any], request: Request = None):
    """Isi / ganti / kosongkan nomor KPJ satu karyawan. Nomor lama tersimpan di riwayat karyawan."""
    actor = principal_of(request) or {}
    kpj = validate_kpj(payload.get("bpjs_number"))
    with db() as conn:
        emp = _employee_in_scope(conn, actor, employee_id)
        if kpj:
            other = conn.execute("SELECT employee_name FROM employees WHERE bpjs_number=? AND id<>?", (kpj, employee_id)).fetchone()
            if other:
                raise HTTPException(status_code=409, detail=f"Nomor KPJ tersebut sudah dipakai {other['employee_name']}.")
        changed = _set_bpjs(conn, actor, emp, kpj, str(payload.get("note") or "Input manual dari halaman BPJS")[:200])
        if changed:
            write_audit(conn, actor, "bpjs_number_set", {"employee": emp["employee_name"], "replaced": bool(emp["bpjs_number"]), "cleared": not kpj},
                        "employee", employee_id)
    return {"ok": True, "id": employee_id, "changed": changed, "bpjs_number": mask_value(kpj), "updated_at": utc_now() if changed else None}


@router.patch("/api/v1/bpjs/{employee_id}/status", dependencies=[Depends(auth)])
def set_bpjs_status(employee_id: str, payload: dict[str, Any], request: Request = None):
    """Tandai kepesertaan BPJS aktif / nonaktif (mis. setelah karyawan resign dilaporkan nonaktif ke BPJS)."""
    status = str(payload.get("status") or "")
    if status not in ("aktif", "nonaktif"):
        raise HTTPException(status_code=400, detail="Status BPJS harus aktif atau nonaktif.")
    actor = principal_of(request) or {}
    with db() as conn:
        emp = _employee_in_scope(conn, actor, employee_id)
        if not emp["bpjs_number"]:
            raise HTTPException(status_code=400, detail="Karyawan ini belum punya nomor BPJS.")
        conn.execute("UPDATE employees SET bpjs_status=?, bpjs_status_at=?, updated_at=? WHERE id=?", (status, utc_now(), utc_now(), employee_id))
        record_history(conn, employee_id, actor, "bpjs_status", {"bpjs_status": [emp["bpjs_status"], status]}, str(payload.get("note") or "")[:200])
        write_audit(conn, actor, "bpjs_status_set", {"employee": emp["employee_name"], "status": status}, "employee", employee_id)
    return {"ok": True, "status": status}


@router.post("/api/v1/shelter/employees/import-bpjs-kpj", dependencies=[Depends(auth)])
async def import_bpjs_kpj(file: UploadFile = File(...), dry_run: str = Form(default="false"), as_job: str = Form(default="false"),
                          request: Request = None):
    """Impor KPJ dari sheet data_upah (kolom NIK & KPJ). dry_run=true → pratinjau tanpa menyimpan.
    Menyimpan berjalan lewat persetujuan dua orang (bila diaktifkan)."""
    actor = principal_of(request) or {}
    raw = await file.read()
    _read_upload(raw, file.filename or "", 10)
    filename = safe_filename(file.filename or "import.xlsx")
    if _is_true(as_job):  # V59: job dengan progres X/N
        return start_job("bpjs_import", actor, lambda p: _bpjs_import_core(raw, filename, dry_run, actor, p))
    return _payload_response(await run_in_threadpool(_bpjs_import_core, raw, filename, dry_run, actor))
