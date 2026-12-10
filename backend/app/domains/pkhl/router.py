"""Endpoint HTTP domain pkhl. Logika ada di modul service domain ini."""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse

from app.core.config import MAX_FILE_BYTES, PKHL_DIR
from app.core.database import db, utc_now
from app.core.files import safe_filename
from app.domains.approvals.service import submit_change_request
from app.domains.auth.service import (
    ENDPOINT_ACCESS,
    OWNER_ONLY_ENDPOINTS,
    auth,
    deny,
    has_access,
    principal_of,
    require_employee_scope,
    site_allowed,
    site_scope_clause,
    write_audit,
)
from app.domains.bpjs.service import _employee_in_scope, _is_true
from app.domains.documents.common import (
    _days_left,
    _last_import,
    _mask_person,
    _overview_filters,
    _pkhl_public,
    _site_options,
    contract_state,
    pkhl_info_map,
)
from app.domains.documents.dedupe import _duplicate_groups
from app.domains.documents.router import check_pkhl
from app.domains.employees.records import CONTRACT_REMIND_DAYS, PKHL_PURGE_DAYS, record_history
from app.domains.jobs.service import start_job
from app.domains.pkhl.retention import retention_status, run_pkhl_retention
from app.domains.pkhl.service import _add_pkhl_document
from app.domains.pkhl.zip_import import (
    _PKHL_PROGRESS,
    PKHL_ATTACH_DIR,
    PKHL_ZIP_MAX_MB,
    _load_manifest,
    _preview_job,
    _summary,
    attachments_for,
    plan_pkhl_zip,
    public_plan_row,
)
from app.domains.projects.module_store import EMPLOYEE_STATUSES

router = APIRouter()

@router.get("/api/v1/pkhl", dependencies=[Depends(auth)])
def list_pkhl_overview(q: str | None = None, status: str = "all", check: bool = False, emp_status: str = "all", site: str | None = None,
                       request: Request = None):
    """Daftar karyawan PHL beserta dokumen PKHL yang berlaku (PDF atau tautan), dan status masa berlaku."""
    actor = principal_of(request) or {}
    where, params = _overview_filters("pkhl", q, emp_status, site, check, actor)
    with db() as conn:
        rows = conn.execute(f"""SELECT e.id, e.employee_name, e.nik, e.company_name, e.site_name, e.employment_type, e.employment_status,
            e.pkhl_check, e.pkhl_check_note, e.phone_number, e.bpjs_number, e.updated_at AS employee_updated_at FROM employees e{where}
            ORDER BY e.employee_name COLLATE NOCASE""", params).fetchall()
        info = pkhl_info_map(conn)
        options = _site_options(conn, "pkhl", emp_status if emp_status in EMPLOYEE_STATUSES else None, actor); last_import = _last_import(conn, "pkhl")
    items = []
    for r in rows:
        item = dict(r); doc = _pkhl_public(info.get(r["id"]))
        item["pkhl"] = doc
        item["has_data"] = bool(doc)
        item["updated_at"] = doc["created_at"] if doc else None
        items.append(item)
    total_items = items
    if status == "matched":
        items = [x for x in items if x["pkhl"]]
    elif status == "missing":
        items = [x for x in items if not x["pkhl"]]
    elif status in ("expired", "soon"):
        items = [x for x in items if x["pkhl"] and x["pkhl"]["state"] == status]
    elif status == "no_dates":
        items = [x for x in items if x["pkhl"] and x["pkhl"].get("undated_count")]
    elif status == "duplicate":
        items = [x for x in items if x["pkhl"] and x["pkhl"].get("duplicate_count")]
    items = [_mask_person(dict(x)) for x in items]
    stamps = [x["updated_at"] for x in total_items if x["updated_at"]]
    return {"items": items, "total": len(total_items),
            "matched": sum(1 for x in total_items if x["pkhl"]), "missing": sum(1 for x in total_items if not x["pkhl"]),
            "expired": sum(1 for x in total_items if x["pkhl"] and x["pkhl"]["state"] == "expired"),
            "soon": sum(1 for x in total_items if x["pkhl"] and x["pkhl"]["state"] == "soon"),
            "no_dates": sum(1 for x in total_items if x["pkhl"] and x["pkhl"].get("undated_count")),
            "duplicate": sum(1 for x in total_items if x["pkhl"] and x["pkhl"].get("duplicate_count")),
            "need_check": sum(1 for x in total_items if x["pkhl_check"]), "last_updated": max(stamps) if stamps else None,
            "last_import": last_import, "remind_days": CONTRACT_REMIND_DAYS, **options}


@router.get("/api/v1/pkhl/alerts", dependencies=[Depends(auth)])
def pkhl_alerts(request: Request = None):
    data = check_pkhl(status="aktif", request=request)
    return {"items": data["alerts"], "remind_days": CONTRACT_REMIND_DAYS}


@router.put("/api/v1/pkhl/{employee_id}", dependencies=[Depends(auth)])
def set_pkhl_link(employee_id: str, payload: dict[str, Any], request: Request = None):
    """Tambah tautan PKHL (dengan nomor & masa berlaku) satu karyawan PHL. Dokumen lama tetap tersimpan sebagai riwayat."""
    actor = principal_of(request) or {}
    with db() as conn:
        emp = _employee_in_scope(conn, actor, employee_id)
        doc_id = _add_pkhl_document(conn, actor, emp, link_url=str(payload.get("link_url") or ""),
                                    contract_number=str(payload.get("contract_number") or ""), valid_from=str(payload.get("valid_from") or ""),
                                    valid_until=str(payload.get("valid_until") or ""), notes=str(payload.get("notes") or "Input manual dari halaman PKHL"),
                                    source="Halaman PKHL")
        write_audit(conn, actor, "pkhl_link_set", {"employee": emp["employee_name"], "valid_until": payload.get("valid_until") or ""}, "employee", employee_id)
    return {"ok": True, "id": employee_id, "document_id": doc_id, "changed": True, "updated_at": utc_now()}


# ---------- Dokumen PKHL per karyawan (form Master Data) ----------
@router.get("/api/v1/shelter/pkhl-documents", dependencies=[Depends(auth)])
def list_pkhl_documents(employee_id: str | None = None, include_deleted: bool = False, request: Request = None):
    actor = principal_of(request) or {}
    clauses, params = [], []
    if not include_deleted:
        clauses.append("d.is_deleted=0")
    if employee_id:
        clauses.append("d.employee_id=?"); params.append(employee_id)
    sc, sp = site_scope_clause(actor)
    if sc:
        clauses.append(sc); params.extend(sp)
    where = (" WHERE " + " AND ".join(clauses)) if clauses else ""
    with db() as conn:
        rows = conn.execute(f"""SELECT d.id,d.employee_id,d.contract_number,d.original_name,d.size_bytes,
            d.valid_from,d.valid_until,d.notes,d.is_deleted,d.deleted_at,d.deleted_by,d.purged_at,d.created_at,d.updated_at,d.link_url,d.source,
            d.date_source,d.read_status,d.read_note,d.renewal_decision,d.renewal_note,d.renewal_at,d.work_date,
            e.employee_name,e.company_name,e.is_active AS employee_active
            FROM pkhl_documents d JOIN employees e ON e.id=d.employee_id{where}
            ORDER BY d.created_at DESC""", params).fetchall()
        current = {i["current"]["id"] for i in pkhl_info_map(conn).values() if i.get("current")}
        dup_ids = {d["id"] for g in _duplicate_groups(conn, "pkhl") for d in g}
        # V59: lampiran (KTP, Foto Masuk, Surat Pernyataan, Perjanjian Bersama) per PKHL + KTP identitas yang dipertahankan
        att = attachments_for(conn, doc_ids=[r["id"] for r in rows]) if rows else {}
        identity = attachments_for(conn, employee_id=employee_id).get("", []) if employee_id else []
    items = []
    for row in rows:
        d = dict(row)
        d["state"] = contract_state(d["valid_until"]) if not d["is_deleted"] else ""
        d["is_current"] = d["id"] in current
        d["duplicate"] = d["id"] in dup_ids
        d["days_left"] = _days_left(d["valid_until"])
        d["restorable"] = bool(d["is_deleted"] and not d["purged_at"])
        d["attachments"] = att.get(d["id"], [])
        items.append(d)
    return {"items": items, "purge_days": PKHL_PURGE_DAYS, "identity_attachments": identity}


@router.post("/api/v1/shelter/pkhl-documents", dependencies=[Depends(auth)])
async def upload_pkhl_document(
    employee_id: str = Form(...),
    file: UploadFile | None = File(default=None),
    link_url: str = Form(default=""),
    contract_number: str = Form(default=""),
    valid_from: str = Form(default=""),
    valid_until: str = Form(default=""),
    notes: str = Form(default=""),
    date_source: str = Form(default="manual"),
    read_note: str = Form(default=""),
    request: Request = None,
):
    """Unggah PDF atau tautan PKHL. V54: aturan sama dengan halaman PKHL (hanya PHL, tautan https://, akses Edit PKHL).
    V56: dokumen yang sama melengkapi dokumen yang ada."""
    actor = principal_of(request) or {}
    link_url = link_url.strip()
    content = None; filename = ""
    if file is not None and getattr(file, "filename", ""):
        if link_url:
            raise HTTPException(status_code=400, detail="Pilih salah satu: unggah PDF atau isi tautan, tidak keduanya.")
        content = await file.read(MAX_FILE_BYTES + 1); filename = file.filename or ""
        if not content:
            raise HTTPException(status_code=400, detail="File PDF kosong.")
    with db() as conn:
        emp = conn.execute("SELECT * FROM employees WHERE id=?", (employee_id,)).fetchone()
        if not emp:
            raise HTTPException(status_code=404, detail="Karyawan tidak ditemukan di Master Data.")
        require_employee_scope(actor, emp)
        out: dict[str, Any] = {}
        doc_id = _add_pkhl_document(conn, actor, emp, link_url=link_url, content=content, filename=filename, contract_number=contract_number,
                                    valid_from=valid_from, valid_until=valid_until, notes=notes, source="Form Master Data",
                                    date_source=date_source, read_status="ok" if date_source in ("auto", "ocr") else "", read_note=read_note, out=out)
        if not doc_id:
            raise HTTPException(status_code=409, detail="Dokumen ini sudah tersimpan untuk karyawan ini (file/nomor sama) dan tidak ada data baru. "
                                                        "Ubah dokumen yang ada lewat tombol Ubah.")
        write_audit(conn, actor, "pkhl_completed" if out.get("merged") else "pkhl_uploaded", {"employee": emp["employee_name"], "kind": "link" if link_url else "pdf",
                    "file": safe_filename(filename) if content else "", "valid_until": valid_until}, "employee", employee_id)
    return {"ok": True, "id": doc_id, "employee_id": employee_id, "kind": "link" if link_url else "pdf", "link_url": link_url,
            "valid_from": valid_from, "valid_until": valid_until, "created_at": utc_now()}


@router.get("/api/v1/shelter/pkhl-documents/{document_id}/file", dependencies=[Depends(auth)])
def download_pkhl_document(document_id: str, request: Request = None):
    actor = principal_of(request) or {}
    with db() as conn:
        row = conn.execute("""SELECT d.original_name, d.stored_name, d.link_url, d.employee_id, e.employee_name, e.site_name
            FROM pkhl_documents d JOIN employees e ON e.id=d.employee_id WHERE d.id=? AND d.is_deleted=0""", (document_id,)).fetchone()
        if not row or not site_allowed(actor, row["site_name"]):
            raise HTTPException(status_code=404, detail="Dokumen PKHL tidak ditemukan.")
        write_audit(conn, actor, "pkhl_downloaded", {"employee": row["employee_name"], "kind": "link" if row["link_url"] else "pdf"},
                    "employee", row["employee_id"])
    if row["link_url"]:
        return {"kind": "link", "link_url": row["link_url"]}
    path = PKHL_DIR / row["stored_name"]
    if not path.is_file():
        raise HTTPException(status_code=404, detail="File PDF tidak ditemukan di penyimpanan.")
    return FileResponse(path, media_type="application/pdf", filename=row["original_name"])


@router.delete("/api/v1/shelter/pkhl-documents/{document_id}", dependencies=[Depends(auth)])
def soft_delete_pkhl_document(document_id: str, request: Request = None):
    actor = principal_of(request) or {}
    with db() as conn:
        row = conn.execute("""SELECT d.*, e.employee_name, e.site_name FROM pkhl_documents d JOIN employees e ON e.id=d.employee_id
            WHERE d.id=? AND d.is_deleted=0""", (document_id,)).fetchone()
        if not row or not site_allowed(actor, row["site_name"]):
            raise HTTPException(status_code=404, detail="Dokumen PKHL tidak ditemukan atau sudah dihapus.")
        conn.execute("UPDATE pkhl_documents SET is_deleted=1, deleted_at=?, deleted_by=?, updated_at=? WHERE id=?",
                     (utc_now(), actor.get("username", ""), utc_now(), document_id))
        record_history(conn, row["employee_id"], actor, "pkhl_deleted", {"pkhl": [row["contract_number"] or row["link_url"][:120] or row["original_name"], ""]})
        write_audit(conn, actor, "pkhl_deleted", {"employee": row["employee_name"], "document": row["contract_number"] or row["original_name"],
                    "document_id": document_id}, "employee", row["employee_id"])
    return {"ok": True, "id": document_id, "deleted": True, "restore_days": PKHL_PURGE_DAYS}


@router.post("/api/v1/shelter/pkhl-documents/{document_id}/restore", dependencies=[Depends(auth)])
def restore_pkhl_document(document_id: str, request: Request = None):
    actor = principal_of(request) or {}
    with db() as conn:
        row = conn.execute("""SELECT d.*, e.employee_name, e.site_name FROM pkhl_documents d JOIN employees e ON e.id=d.employee_id
            WHERE d.id=? AND d.is_deleted=1""", (document_id,)).fetchone()
        if not row or not site_allowed(actor, row["site_name"]):
            raise HTTPException(status_code=404, detail="Dokumen terhapus tidak ditemukan.")
        if row["purged_at"]:
            raise HTTPException(status_code=409, detail="File PDF ini sudah dibersihkan permanen dan tidak dapat dipulihkan.")
        conn.execute("UPDATE pkhl_documents SET is_deleted=0, deleted_at='', deleted_by='', updated_at=? WHERE id=?", (utc_now(), document_id))
        record_history(conn, row["employee_id"], actor, "pkhl_restored", {"pkhl": ["", row["contract_number"] or row["link_url"][:120] or row["original_name"]]})
        write_audit(conn, actor, "pkhl_restored", {"employee": row["employee_name"], "document_id": document_id}, "employee", row["employee_id"])
    return {"ok": True}


@router.post("/api/v1/pkhl/import-zip", dependencies=[Depends(auth)])
async def import_pkhl_zip(file: UploadFile = File(...), dry_run: str = Form(default="true"), request: Request = None):
    """Unggah ZIP PKHL harian → job pratinjau. Balasan {job_id}; hasil job berisi token untuk diajukan."""
    actor = principal_of(request) or {}
    name = safe_filename(file.filename or "pkhl.zip")
    if not name.lower().endswith(".zip"):
        raise HTTPException(status_code=400, detail="File harus berformat .zip.")
    limit = PKHL_ZIP_MAX_MB * 1024 * 1024
    raw = await file.read(limit + 1)
    if len(raw) > limit:
        raise HTTPException(status_code=413, detail=f"Ukuran ZIP melebihi batas {PKHL_ZIP_MAX_MB} MB.")
    if not raw.startswith(b"PK"):
        raise HTTPException(status_code=400, detail="File bukan ZIP yang valid.")
    if not _is_true(dry_run):
        raise HTTPException(status_code=400, detail="Unggah ZIP selalu dimulai dengan pratinjau. Setelah diperiksa, ajukan lewat tombol Terapkan.")
    return start_job("pkhl_zip_preview", actor, _preview_job(raw, name, actor, len(raw)))


@router.get("/api/v1/pkhl/import-zip/{token}", dependencies=[Depends(auth)])
def pkhl_zip_preview_again(token: str, request: Request = None):
    """Pratinjau ulang (mis. setelah memilih site) memakai data terbaru Master Data."""
    actor = principal_of(request) or {}
    man = _load_manifest(token)
    if man.get("owner_id") != actor.get("id") and not actor.get("is_owner"):
        raise HTTPException(status_code=404, detail="Pratinjau tidak ditemukan.")
    with db() as conn:
        plan = plan_pkhl_zip(conn, man["rows"], actor)
    return {"token": token, "filename": man.get("filename"), "counts": _summary(plan), "rows": [public_plan_row(x) for x in plan]}


@router.post("/api/v1/pkhl/import-zip/submit", dependencies=[Depends(auth)])
def submit_pkhl_zip(payload: dict[str, Any], request: Request = None):
    """Ajukan hasil pratinjau ke alur Persetujuan. ``sites`` = {key: {name, create}} untuk site yang belum terdaftar."""
    actor = principal_of(request) or {}
    token = str(payload.get("token") or "")
    man = _load_manifest(token)
    if man.get("owner_id") != actor.get("id"):
        raise HTTPException(status_code=404, detail="Pratinjau tidak ditemukan.")
    sites = payload.get("sites") if isinstance(payload.get("sites"), dict) else {}
    with db() as conn:
        plan = plan_pkhl_zip(conn, man["rows"], actor, sites)
    s = _summary(plan)
    missing = [public_plan_row(p)["name"] for p in plan if p["status"] == "new_employee" and not p.get("site_registered")]
    if missing:
        raise HTTPException(status_code=400, detail=f"Pilih site untuk {len(missing)} karyawan baru yang site-nya belum terdaftar: "
                                                    + ", ".join(missing[:5]) + (" …" if len(missing) > 5 else ""))
    todo = [p for p in plan if p["status"] in ("new_employee", "new_pkhl", "completed")]
    if not todo:
        return {"ok": True, "nothing_to_apply": True, "counts": s}
    if s["new_employee"] and not has_access(actor, "employees", "edit"):
        raise deny(actor, request, "Ada karyawan baru: perlu akses Edit Master Data Karyawan.")
    if any((p.get("site_choice") or {}).get("create") for p in todo) and not has_access(actor, "employees", "edit"):
        raise deny(actor, request, "Menambah site baru memerlukan akses Edit Master Data Karyawan.")
    body = {"scope": "pkhl_zip", "token": token, "filename": man.get("filename", "pkhl.zip"), "sites": sites,
            "records": [p["key"] for p in todo]}
    label = f"Impor ZIP PKHL — {man.get('filename', '')}"
    summary = (f"{s['new_employee']} karyawan baru, {s['new_pkhl'] + s['completed']} PKHL, {s['attachments']} lampiran, "
               f"{s['duplicate']} duplikat, {s['conflict']} konflik, {s['error']} error")

    def work(p: Any) -> dict[str, Any]:
        tok = _PKHL_PROGRESS.set(p)
        try:
            with db() as conn:
                req = submit_change_request(conn, actor, "bulk_import", "pkhl", label, summary, body)
        finally:
            _PKHL_PROGRESS.reset(tok)
        if req.get("pending"):
            return {"pending": True, "request_id": req["id"],
                    "summary": f"Diajukan — menunggu persetujuan orang kedua ({req.get('approvers', 0)} penyetuju)."}
        res = req.get("result") or {}
        return {"applied": True, "request_id": req["id"], **res}

    return start_job("pkhl_zip_submit", actor, work)


@router.get("/api/v1/shelter/employees/{employee_id}/pkhl-attachments", dependencies=[Depends(auth)])
def list_pkhl_attachments(employee_id: str, request: Request = None):
    actor = principal_of(request) or {}
    with db() as conn:
        emp = conn.execute("SELECT id, site_name FROM employees WHERE id=?", (employee_id,)).fetchone()
        if not emp or not site_allowed(actor, emp["site_name"]):
            raise HTTPException(status_code=404, detail="Karyawan tidak ditemukan.")
        return {"items": attachments_for(conn, employee_id=employee_id)}


@router.get("/api/v1/shelter/pkhl-attachments/{attachment_id}/file", dependencies=[Depends(auth)])
def open_pkhl_attachment(attachment_id: str, request: Request = None):
    """Buka lampiran (PDF di tab baru, JPG/PNG tampil sebagai gambar). Cek site + hak lihat PKHL, dicatat di log."""
    actor = principal_of(request) or {}
    with db() as conn:
        r = conn.execute("""SELECT a.*, e.site_name, e.employee_name FROM pkhl_attachments a JOIN employees e ON e.id=a.employee_id
            WHERE a.id=? AND a.is_deleted=0""", (attachment_id,)).fetchone()
        if not r or not site_allowed(actor, r["site_name"]):
            raise HTTPException(status_code=404, detail="Lampiran tidak ditemukan.")
        path = (PKHL_ATTACH_DIR / r["stored_name"]).resolve()
        if PKHL_ATTACH_DIR not in path.parents or not path.is_file():
            raise HTTPException(status_code=404, detail="File lampiran tidak ditemukan (mungkin sudah terhapus oleh retensi).")
        write_audit(conn, actor, "pkhl_attachment_opened", {"employee": r["employee_name"], "kind": r["kind"], "work_date": r["work_date"]},
                    "pkhl_attachment", attachment_id)
    media = r["mime"] if r["mime"] in ("application/pdf", "image/jpeg", "image/png") else "application/octet-stream"
    return FileResponse(path, media_type=media, headers={
        "Content-Disposition": f'inline; filename="{safe_filename(r["original_name"] or "lampiran")}"',
        "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"})


ENDPOINT_ACCESS.update({
    "import_pkhl_zip": ("pkhl", "edit"), "pkhl_zip_preview_again": ("pkhl", "edit"), "submit_pkhl_zip": ("pkhl", "edit"),
    "list_pkhl_attachments": (("employees", "pkhl"), "view"), "open_pkhl_attachment": (("employees", "pkhl"), "view"),
})


@router.get("/api/v1/pkhl/retention", dependencies=[Depends(auth)])
def pkhl_retention_info(request: Request = None):
    """Info masa simpan untuk halaman PKHL: jumlah yang akan terhapus dalam 7 hari + pratinjau pembersihan sekarang."""
    return retention_status()


@router.post("/api/v1/pkhl/retention/run", dependencies=[Depends(auth)])
def pkhl_retention_run(request: Request = None):
    """Jalankan pembersihan sekarang (khusus Pemilik) → job 2 tahap."""
    actor = principal_of(request) or {}
    return start_job("pkhl_retention", actor, lambda p: run_pkhl_retention(actor, p, "manual"))
OWNER_ONLY_ENDPOINTS.add("pkhl_retention_run")
