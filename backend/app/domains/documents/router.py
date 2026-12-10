"""Endpoint HTTP domain documents. Logika ada di modul service domain ini."""
from __future__ import annotations

import re
from typing import Any

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from starlette.concurrency import run_in_threadpool

from app.core.config import MAX_FILE_BYTES, MAX_FILE_MB
from app.core.database import db, utc_now
from app.domains.auth.service import actor_sites, auth, deny, principal_of, require_access, site_allowed, write_audit
from app.domains.bpjs.service import _employee_in_scope
from app.domains.documents import contract_reader
from app.domains.documents.bulk_import import _doc_import_endpoint
from app.domains.documents.common import (
    _apply_orphan,
    _check_payload,
    _orphan_item,
    _require_scope_edit,
    _scope_access,
    _validate_orphan_value,
)
from app.domains.documents.dedupe import _dedupe
from app.domains.documents.reader import (
    _DOC_TYPE_OF_SCOPE,
    _EMP_TYPE_OF_SCOPE,
    CONTRACT_READER_BATCH,
    _autofill_apply,
    _autofill_preview,
    _public_read,
    _read_checks,
    _read_stored,
)
from app.domains.employees.profile import SENSITIVE_EMPLOYEE_FIELDS, validate_https_link, validate_period
from app.domains.employees.records import DATE_SOURCES, _diff, _doc_cols, _set_doc_meta, record_history
from app.domains.exports.service import mask_value
from app.domains.jobs.service import start_job

router = APIRouter()

@router.get("/api/v1/pkwt/check", dependencies=[Depends(auth)])
def check_pkwt(q: str | None = None, status: str = "aktif", mode: str = "missing", site: str | None = None, request: Request = None):
    """Karyawan Reguler tanpa PKWT + data PKWT hasil impor yang karyawannya tidak terdaftar."""
    return _check_payload("pkwt", q, status, mode, site, principal_of(request))


@router.get("/api/v1/pkhl/check", dependencies=[Depends(auth)])
def check_pkhl(q: str | None = None, status: str = "aktif", mode: str = "missing", site: str | None = None, request: Request = None):
    """Karyawan PHL tanpa PKHL + data PKHL hasil impor yang karyawannya tidak terdaftar."""
    return _check_payload("pkhl", q, status, mode, site, principal_of(request))


@router.get("/api/v1/bpjs/check", dependencies=[Depends(auth)])
def check_bpjs(q: str | None = None, status: str = "aktif", mode: str = "missing", site: str | None = None, request: Request = None):
    """Karyawan (semua jenis) tanpa nomor BPJS + nomor KPJ hasil impor yang karyawannya tidak terdaftar."""
    return _check_payload("bpjs", q, status, mode, site, principal_of(request))


@router.post("/api/v1/employees/reveal", dependencies=[Depends(auth)])
def reveal_employee_sensitive(payload: dict[str, Any], request: Request = None):
    """Tampilkan nilai lengkap data penting (tombol Tampilkan). Butuh izin 'Data penting' + akses Lihat ke salah satu menu karyawan.
    Selalu tercatat di Log Aktivitas, termasuk daftar karyawan yang dibuka."""
    actor = principal_of(request) or {}
    require_access(actor, ("employees", "bpjs", "pkwt", "pkhl"), "view")
    def id_list(key: str) -> list[str]:
        raw = payload.get(key) or []
        if not isinstance(raw, list): raise HTTPException(status_code=400, detail=f"{key} harus berupa daftar.")
        return [str(i) for i in raw[:500] if i]
    emp_ids, orphan_ids = id_list("employee_ids"), id_list("orphan_ids")
    employees: dict[str, Any] = {}; orphans: dict[str, Any] = {}
    with db() as conn:
        if emp_ids:
            marks = ",".join("?" * len(emp_ids))
            for r in conn.execute(f"SELECT id, site_name, {', '.join(SENSITIVE_EMPLOYEE_FIELDS)} FROM employees WHERE id IN ({marks})", emp_ids):
                if site_allowed(actor, r["site_name"]):
                    employees[r["id"]] = {f: r[f] or "" for f in SENSITIVE_EMPLOYEE_FIELDS}
        if orphan_ids:
            marks = ",".join("?" * len(orphan_ids))
            for r in conn.execute(f"SELECT id, scope, nik, value FROM import_orphans WHERE id IN ({marks})", orphan_ids):
                if _scope_access(actor, r["scope"]) in ("view", "edit") and actor_sites(actor) is None:
                    orphans[r["id"]] = {"nik": r["nik"], "value": r["value"]}
        write_audit(conn, actor, "sensitive_revealed", {"employees": len(employees), "orphans": len(orphans),
                    "context": str(payload.get("context") or "")[:20], "employee_ids": list(employees)[:100]},
                    "employee", list(employees)[0] if len(employees) == 1 else "")
    return {"employees": employees, "orphans": orphans}


@router.patch("/api/v1/import-orphans/{orphan_id}", dependencies=[Depends(auth)])
def update_import_orphan(orphan_id: str, payload: dict[str, Any], request: Request = None):
    """Perbaiki NIK / nilai (tautan atau KPJ) pada data tanpa karyawan. Bila cocok tepat satu orang, data otomatis diterapkan."""
    if set(payload) - {"nik", "value", "apply"}:
        raise HTTPException(status_code=400, detail="Field perubahan tidak valid.")
    actor = principal_of(request) or {}
    if actor_sites(actor) is not None:
        raise deny(actor, request, "Akun yang dibatasi per site tidak dapat mengubah data tanpa karyawan.")
    with db() as conn:
        row = conn.execute("SELECT * FROM import_orphans WHERE id=?", (orphan_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Data tidak ditemukan.")
        scope = row["scope"]; _require_scope_edit(actor, scope, request)
        nik = str(payload.get("nik", row["nik"]) or "").strip()
        if not re.fullmatch(r"\d{16}", nik):
            raise HTTPException(status_code=400, detail="NIK harus terdiri dari tepat 16 angka.")
        value = _validate_orphan_value(scope, payload.get("value", row["value"]))
        if nik != row["nik"] and conn.execute("SELECT 1 FROM import_orphans WHERE scope=? AND nik=? AND id<>?", (scope, nik, orphan_id)).fetchone():
            raise HTTPException(status_code=409, detail="NIK tersebut sudah ada di daftar ini. Hapus salah satu catatan terlebih dahulu.")
        changed = nik != row["nik"] or value != row["value"]
        if changed:
            conn.execute("UPDATE import_orphans SET nik=?, value=?, updated_at=? WHERE id=?", (nik, value, utc_now(), orphan_id))
        applied = None
        if payload.get("apply", True) is not False:
            applied = _apply_orphan(conn, scope, nik, value, row["source_file"], actor)
            if applied:
                conn.execute("DELETE FROM import_orphans WHERE id=?", (orphan_id,))
        write_audit(conn, actor, "import_orphan_updated", {"scope": scope, "changed": changed, "applied": bool(applied),
                    "employee": (applied or {}).get("employee_name", "")}, "import_orphan", orphan_id)
        fresh = conn.execute("SELECT * FROM import_orphans WHERE id=?", (orphan_id,)).fetchone()
        item = _orphan_item(conn, scope, fresh) if fresh else None
    if item:
        item["nik"] = mask_value(item["nik"]); item["phone_number"] = mask_value(item["phone_number"])
        if scope == "bpjs": item["value"] = mask_value(item["value"])
    return {"ok": True, "applied": bool(applied), "employee_name": (applied or {}).get("employee_name", ""), "item": item}


@router.delete("/api/v1/import-orphans/{orphan_id}", dependencies=[Depends(auth)])
def dismiss_import_orphan(orphan_id: str, request: Request = None):
    """Hapus satu baris 'data tanpa karyawan' dari daftar pengecekan (mis. NIK salah ketik)."""
    actor = principal_of(request) or {}
    if actor_sites(actor) is not None:
        raise deny(actor, request, "Akun yang dibatasi per site tidak dapat menghapus data tanpa karyawan.")
    with db() as conn:
        row = conn.execute("SELECT scope, nik FROM import_orphans WHERE id=?", (orphan_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Data tidak ditemukan.")
        _require_scope_edit(actor, row["scope"], request)
        conn.execute("DELETE FROM import_orphans WHERE id=?", (orphan_id,))
        write_audit(conn, actor, "import_orphan_dismissed", {"scope": row["scope"]}, "import_orphan", orphan_id)
    return {"ok": True, "id": orphan_id}


@router.post("/api/v1/pkhl/import", dependencies=[Depends(auth)])
async def import_pkhl_links(file: UploadFile = File(...), dry_run: str = Form(default="false"), read_links: str = Form(default="false"),
                            as_job: str = Form(default="false"), request: Request = None):
    """Impor massal PKHL dari sheet LOG_PKHL (NIK, Link PDF PKHL, opsional Nomor PKHL / Tanggal Mulai / Tanggal Berakhir).
    V55: read_links=true membaca masa berlaku dari dokumen untuk baris yang tanggalnya kosong. V59: as_job=true → job X/N."""
    return await _doc_import_endpoint("pkhl", file, dry_run, request, read_links, as_job)


@router.post("/api/v1/pkwt/import", dependencies=[Depends(auth)])
async def import_pkwt_links(file: UploadFile = File(...), dry_run: str = Form(default="false"), read_links: str = Form(default="false"),
                            as_job: str = Form(default="false"), request: Request = None):
    """Impor massal PKWT dari sheet LOG_PKWT (NIK, Link PDF PKWT, opsional Nomor PKWT / Tanggal Mulai / Tanggal Berakhir).
    V55: read_links=true membaca masa berlaku dari dokumen untuk baris yang tanggalnya kosong. V59: as_job=true → job X/N."""
    return await _doc_import_endpoint("pkwt", file, dry_run, request, read_links, as_job)


@router.post("/api/v1/contracts/read", dependencies=[Depends(auth)])
async def read_contract_document(kind: str = Form(...), link_url: str = Form(default=""), file: UploadFile | None = File(default=None),
                                 employee_id: str = Form(default=""), request: Request = None):
    """Baca nomor, masa berlaku, NIK, dan nama dari PDF / tautan kontrak. Tidak menyimpan apa pun — hanya usulan isian form."""
    actor = principal_of(request) or {}
    kind = kind.strip().lower()
    if kind not in _DOC_TYPE_OF_SCOPE:
        raise HTTPException(status_code=400, detail="Jenis dokumen harus pkwt atau pkhl.")
    require_access(actor, kind, "edit")
    content = None; filename = ""
    if file is not None and getattr(file, "filename", ""):
        content = await file.read(MAX_FILE_BYTES + 1); filename = file.filename or ""
        if len(content) > MAX_FILE_BYTES:
            raise HTTPException(status_code=413, detail=f"Ukuran PDF melebihi batas {MAX_FILE_MB} MB.")
    elif link_url.strip():
        link_url = validate_https_link(link_url.strip(), 2000, "Tautan dokumen")
    else:
        raise HTTPException(status_code=400, detail="Isi tautan dokumen atau pilih file PDF.")
    emp = None
    if employee_id:
        with db() as conn:
            emp = _employee_in_scope(conn, actor, employee_id)
    try:
        res = await run_in_threadpool(contract_reader.read_document, content=content, link_url="" if content else link_url, filename=filename)
    except contract_reader.ReadError as exc:
        with db() as conn:
            write_audit(conn, actor, "contract_read_failed", {"kind": kind, "source": "pdf" if content else "link", "code": exc.code},
                        "employee" if emp is not None else "", employee_id)
        raise HTTPException(status_code=422, detail=str(exc))
    match = None
    with db() as conn:
        if emp is None and res.get("nik"):
            cands = [e for e in conn.execute("SELECT * FROM employees WHERE nik=? AND nik<>''", (res["nik"],)).fetchall()
                     if site_allowed(actor, e["site_name"])]
            if len(cands) == 1:
                emp = cands[0]
        if emp is not None:
            match = {"id": emp["id"], "employee_name": emp["employee_name"], "employment_type": emp["employment_type"],
                     "site_name": emp["site_name"], "type_ok": emp["employment_type"] == _EMP_TYPE_OF_SCOPE[kind],
                     "nik_ok": bool(res.get("nik")) and res["nik"] == emp["nik"]}
        res["warnings"] = list(res.get("warnings") or []) + _read_checks(kind, res, emp)
        write_audit(conn, actor, "contract_read", {"kind": kind, "source": "pdf" if content else "link", "method": res.get("text_method"),
                    "found": [k for k in ("contract_number", "start_date", "end_date", "nik", "name") if res.get(k)],
                    "warnings": len(res["warnings"])}, "employee" if emp is not None else "", emp["id"] if emp is not None else "")
    return {"ok": True, "result": _public_read(actor, res), "employee": match}


@router.post("/api/v1/pkwt/autofill-dates", dependencies=[Depends(auth)])
async def autofill_pkwt_dates(payload: dict[str, Any], request: Request = None):
    """Kontrak PKWT yang belum bertanggal: dry_run=true membaca dokumennya (usulan), lalu kirim items untuk disimpan."""
    actor = principal_of(request) or {}
    if payload.get("dry_run", True) is not False:
        limit = int(payload.get("limit") or CONTRACT_READER_BATCH)
        if payload.get("as_job") is True:  # V59: progres X/N dokumen
            return start_job("pkwt_autofill", actor, lambda p: _autofill_preview("pkwt", actor, limit, p))
        return await run_in_threadpool(_autofill_preview, "pkwt", actor, limit)
    return _autofill_apply("pkwt", actor, payload.get("items") or [])


@router.post("/api/v1/pkhl/autofill-dates", dependencies=[Depends(auth)])
async def autofill_pkhl_dates(payload: dict[str, Any], request: Request = None):
    """Dokumen PKHL yang belum bertanggal: dry_run=true membaca dokumennya (usulan), lalu kirim items untuk disimpan."""
    actor = principal_of(request) or {}
    if payload.get("dry_run", True) is not False:
        limit = int(payload.get("limit") or CONTRACT_READER_BATCH)
        if payload.get("as_job") is True:  # V59: progres X/N dokumen
            return start_job("pkhl_autofill", actor, lambda p: _autofill_preview("pkhl", actor, limit, p))
        return await run_in_threadpool(_autofill_preview, "pkhl", actor, limit)
    return _autofill_apply("pkhl", actor, payload.get("items") or [])


@router.post("/api/v1/pkwt/dedupe", dependencies=[Depends(auth)])
def dedupe_pkwt(payload: dict[str, Any], request: Request = None):
    """Rapikan kontrak PKWT ganda (file Drive sama / PDF identik / nomor sama). dry_run=true → pratinjau. Dokumen yang dilepas bisa dipulihkan."""
    return _dedupe("pkwt", payload, request)


@router.post("/api/v1/pkhl/dedupe", dependencies=[Depends(auth)])
def dedupe_pkhl(payload: dict[str, Any], request: Request = None):
    """Rapikan dokumen PKHL ganda. dry_run=true → pratinjau."""
    return _dedupe("pkhl", payload, request)


@router.post("/api/v1/documents/{scope}/{doc_id}/read", dependencies=[Depends(auth)])
async def read_stored_document(scope: str, doc_id: str, request: Request = None):
    """Baca ulang satu dokumen yang sudah tersimpan (tautan/PDF). Tidak mengubah tanggal — hasilnya usulan untuk form Ubah."""
    actor = principal_of(request) or {}
    if scope not in _DOC_TYPE_OF_SCOPE:
        raise HTTPException(status_code=404, detail="Jenis dokumen tidak dikenal.")
    require_access(actor, scope, "edit")
    table, cs, ce = _doc_cols(scope)
    with db() as conn:
        row = conn.execute(f"SELECT * FROM {table} WHERE id=? AND is_deleted=0", (doc_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Dokumen tidak ditemukan.")
        emp = _employee_in_scope(conn, actor, row["employee_id"])
    res = await run_in_threadpool(_read_stored, scope, dict(row))
    with db() as conn:
        if res.get("error"):
            _set_doc_meta(conn, scope, doc_id, read_status="error", read_note=res["error"][:300], read_at=utc_now())
            write_audit(conn, actor, "contract_read_failed", {"kind": scope, "source": "stored", "code": res.get("code", "")}, "employee", emp["id"])
            raise HTTPException(status_code=422, detail=res["error"])
        res["warnings"] = list(res.get("warnings") or []) + _read_checks(scope, res, emp)
        if not (res.get("start_date") and res.get("end_date")):
            _set_doc_meta(conn, scope, doc_id, read_status="not_found", read_note="Masa berlaku tidak ditemukan di dokumen", read_at=utc_now())
        write_audit(conn, actor, "contract_read", {"kind": scope, "source": "stored", "method": res.get("text_method"),
                    "found": [k for k in ("contract_number", "start_date", "end_date") if res.get(k)]}, "employee", emp["id"])
    return {"ok": True, "result": _public_read(actor, res)}


@router.patch("/api/v1/shelter/pkhl-documents/{document_id}", dependencies=[Depends(auth)])
def update_pkhl_document(document_id: str, payload: dict[str, Any], request: Request = None):
    """Ubah nomor, masa berlaku, atau catatan dokumen PKHL (V56)."""
    allowed = {"contract_number", "valid_from", "valid_until", "notes", "date_source"}
    if not payload or set(payload) - allowed:
        raise HTTPException(status_code=400, detail="Field perubahan tidak valid.")
    actor = principal_of(request) or {}
    with db() as conn:
        d = conn.execute("SELECT * FROM pkhl_documents WHERE id=? AND is_deleted=0", (document_id,)).fetchone()
        if not d:
            raise HTTPException(status_code=404, detail="Dokumen PKHL tidak ditemukan.")
        emp = _employee_in_scope(conn, actor, d["employee_id"])
        vf, vu = validate_period(payload.get("valid_from", d["valid_from"]), payload.get("valid_until", d["valid_until"]))
        new = {"contract_number": str(payload.get("contract_number", d["contract_number"]) or "").strip()[:100], "valid_from": vf, "valid_until": vu,
               "notes": str(payload.get("notes", d["notes"]) or "").strip()[:1000]}
        changes = _diff(d, new, new.keys())
        if changes:
            conn.execute(f"UPDATE pkhl_documents SET {', '.join(f'{k}=?' for k in new)}, updated_at=? WHERE id=?", [*new.values(), utc_now(), document_id])
            if "valid_from" in changes or "valid_until" in changes:
                ds = str(payload.get("date_source") or "manual")
                _set_doc_meta(conn, "pkhl", document_id, date_source=ds if ds in DATE_SOURCES else "manual",
                              read_status="ok" if ds in ("auto", "ocr") else "", read_note="")
            record_history(conn, emp["id"], actor, "pkhl_updated", changes)
            write_audit(conn, actor, "pkhl_document_updated", {"employee": emp["employee_name"], "fields": sorted(changes)}, "employee", emp["id"])
    return {"ok": True, "changed": sorted(changes)}
