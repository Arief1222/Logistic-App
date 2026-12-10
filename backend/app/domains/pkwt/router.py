"""Endpoint HTTP domain pkwt. Logika ada di modul service domain ini."""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse

from app.core.config import MAX_FILE_BYTES
from app.core.database import db, utc_now
from app.domains.auth.service import _wib_today, auth, principal_of, write_audit
from app.domains.bpjs.service import _employee_in_scope
from app.domains.documents.common import (
    _days_left,
    _last_import,
    _mask_person,
    _overview_filters,
    _pkwt_public,
    _site_options,
    pkwt_info_map,
)
from app.domains.documents.dedupe import _duplicate_groups
from app.domains.documents.router import check_pkwt
from app.domains.employees.profile import validate_https_link, validate_period
from app.domains.employees.records import (
    CONTRACT_REMIND_DAYS,
    DATE_SOURCES,
    PKHL_PURGE_DAYS,
    PKWT_DIR,
    _diff,
    _set_doc_meta,
    link_key,
    record_history,
)
from app.domains.pkwt.service import _add_pkwt_contract, _clean_compensation, _pkwt_contract_public
from app.domains.projects.module_store import EMPLOYEE_STATUSES, _valid_date_text

router = APIRouter()

@router.get("/api/v1/pkwt", dependencies=[Depends(auth)])
def list_pkwt_documents(q: str | None = None, status: str = "all", check: bool = False, emp_status: str = "all", site: str | None = None,
                        request: Request = None):
    """Daftar karyawan Reguler beserta kontrak PKWT yang berlaku dan peringatannya."""
    actor = principal_of(request) or {}
    where, params = _overview_filters("pkwt", q, emp_status, site, check, actor)
    with db() as conn:
        rows = [dict(r) for r in conn.execute(f"""SELECT e.id, e.employee_name, e.nik, e.company_name, e.site_name, e.employment_type, e.employment_status,
            e.pkwt_check, e.pkwt_check_note, e.phone_number, e.bpjs_number, e.updated_at AS employee_updated_at
            FROM employees e{where} ORDER BY e.employee_name COLLATE NOCASE""", params).fetchall()]
        info = pkwt_info_map(conn)
        options = _site_options(conn, "pkwt", emp_status if emp_status in EMPLOYEE_STATUSES else None, actor); last_import = _last_import(conn, "pkwt")
    for r in rows:
        p = _pkwt_public(info.get(r["id"]))
        r["pkwt"] = p
        r["has_data"] = bool(p)
        # kolom lama (kompatibel tampilan V51)
        r["link_url"] = (p or {}).get("link_url", ""); r["contract_number"] = (p or {}).get("contract_number", "")
        r["updated_at"] = (p or {}).get("updated_at")
    total_items = rows
    flt = {"matched": lambda r: r["has_data"], "missing": lambda r: not r["has_data"],
           "expired": lambda r: r["pkwt"] and "expired" in r["pkwt"]["alerts"], "soon": lambda r: r["pkwt"] and "soon" in r["pkwt"]["alerts"],
           "limit": lambda r: r["pkwt"] and any(a in r["pkwt"]["alerts"] for a in ("limit_exceeded", "limit_near")),
           "compensation": lambda r: r["pkwt"] and "compensation_due" in r["pkwt"]["alerts"],
           "no_dates": lambda r: r["pkwt"] and "no_dates" in r["pkwt"]["alerts"], "duplicate": lambda r: r["pkwt"] and "duplicate" in r["pkwt"]["alerts"]}
    items = [r for r in rows if flt[status](r)] if status in flt else rows
    items = [_mask_person(r) for r in items]
    stamps = [r["updated_at"] for r in total_items if r.get("updated_at")]
    cnt = lambda a: sum(1 for x in total_items if x["pkwt"] and a in x["pkwt"]["alerts"])
    return {"items": items, "total": len(total_items),
            "matched": sum(1 for x in total_items if x["has_data"]), "missing": sum(1 for x in total_items if not x["has_data"]),
            "expired": cnt("expired"), "soon": cnt("soon"), "limit_exceeded": cnt("limit_exceeded"), "limit_near": cnt("limit_near"),
            "compensation_due": cnt("compensation_due"), "no_dates": cnt("no_dates"), "duplicate": cnt("duplicate"),
            "need_check": sum(1 for x in total_items if x.get("pkwt_check")), "last_updated": max(stamps) if stamps else None,
            "last_import": last_import, "remind_days": CONTRACT_REMIND_DAYS, **options}


@router.get("/api/v1/pkwt/alerts", dependencies=[Depends(auth)])
def pkwt_alerts(request: Request = None):
    data = check_pkwt(status="aktif", request=request)
    return {"items": data["alerts"], "remind_days": CONTRACT_REMIND_DAYS}


@router.get("/api/v1/pkwt/{employee_id}/contracts", dependencies=[Depends(auth)])
def list_pkwt_contracts(employee_id: str, include_deleted: bool = False, request: Request = None):
    actor = principal_of(request) or {}
    with db() as conn:
        emp = _employee_in_scope(conn, actor, employee_id)
        rows = conn.execute("SELECT * FROM pkwt_contracts WHERE employee_id=?" + ("" if include_deleted else " AND is_deleted=0"),
                            (employee_id,)).fetchall()
        info = pkwt_info_map(conn).get(employee_id)
        dup_ids = {d["id"] for g in _duplicate_groups(conn, "pkwt") if g[0]["employee_id"] == employee_id for d in g}
    # V56: urut menurut masa berlaku; kontrak tanpa tanggal di akhir dan tidak diberi nomor urut perpanjangan
    rows = sorted(rows, key=lambda r: (r["is_deleted"], 0 if r["start_date"] else 1, r["start_date"] or "", r["created_at"]))
    items = [_pkwt_contract_public(r) for r in rows]
    cur_id = (info or {}).get("current", {}) or {}
    seq = 0
    today = _wib_today()
    for it in items:
        if it["is_deleted"]:
            continue
        if it["start_date"]:
            seq += 1; it["sequence"] = seq
        else:
            it["sequence"] = None
        it["is_current"] = it["id"] == cur_id.get("id")
        it["duplicate"] = it["id"] in dup_ids
        it["days_left"] = _days_left(it["end_date"])
        it["ended"] = bool(it["end_date"] and it["end_date"] < today)
    return {"employee": {"id": emp["id"], "employee_name": emp["employee_name"], "employment_type": emp["employment_type"]},
            "items": items, "summary": _pkwt_public(info)}


@router.post("/api/v1/pkwt/{employee_id}/contracts", dependencies=[Depends(auth)])
async def add_pkwt_contract(employee_id: str, file: UploadFile | None = File(default=None), link_url: str = Form(default=""),
                            contract_number: str = Form(default=""), start_date: str = Form(default=""), end_date: str = Form(default=""),
                            notes: str = Form(default=""), compensation_amount: str = Form(default=""), compensation_paid_at: str = Form(default=""),
                            date_source: str = Form(default="manual"), read_note: str = Form(default=""), request: Request = None):
    """Tambah kontrak PKWT (awal atau perpanjangan) berupa PDF atau tautan, dengan nomor dan masa berlaku.
    V56: dokumen yang sama (file Drive sama / PDF identik / nomor sama) melengkapi kontrak yang ada."""
    actor = principal_of(request) or {}
    content = None; filename = ""
    if file is not None and getattr(file, "filename", ""):
        if link_url.strip():
            raise HTTPException(status_code=400, detail="Pilih salah satu: unggah PDF atau isi tautan, tidak keduanya.")
        content = await file.read(MAX_FILE_BYTES + 1); filename = file.filename or ""
    out: dict[str, Any] = {}
    with db() as conn:
        emp = _employee_in_scope(conn, actor, employee_id)
        doc_id = _add_pkwt_contract(conn, actor, emp, link_url=link_url.strip(), content=content, filename=filename,
                                    contract_number=contract_number, start_date=start_date, end_date=end_date, notes=notes,
                                    source="Input manual", compensation_amount=compensation_amount, compensation_paid_at=compensation_paid_at,
                                    date_source=date_source, read_status="ok" if date_source in ("auto", "ocr") else "", read_note=read_note, out=out)
        if not doc_id:
            raise HTTPException(status_code=409, detail="Dokumen ini sudah tersimpan untuk karyawan ini (file/nomor sama) dan tidak ada data baru. "
                                                        "Ubah kontrak yang ada lewat tombol Ubah.")
        write_audit(conn, actor, "pkwt_contract_completed" if out.get("merged") else "pkwt_contract_added",
                    {"employee": emp["employee_name"], "number": contract_number, "start": start_date,
                     "end": end_date, "kind": "pdf" if content else "link", "date_source": date_source}, "employee", employee_id)
    return {"ok": True, "id": doc_id, "merged": bool(out.get("merged"))}


@router.patch("/api/v1/pkwt/contracts/{contract_id}", dependencies=[Depends(auth)])
def update_pkwt_contract(contract_id: str, payload: dict[str, Any], request: Request = None):
    """Ubah nomor, masa berlaku, catatan, atau catat uang kompensasi kontrak PKWT."""
    allowed = {"contract_number", "start_date", "end_date", "notes", "compensation_amount", "compensation_paid_at", "link_url", "date_source"}
    if not payload or set(payload) - allowed:
        raise HTTPException(status_code=400, detail="Field perubahan tidak valid.")
    actor = principal_of(request) or {}
    with db() as conn:
        c = conn.execute("SELECT * FROM pkwt_contracts WHERE id=? AND is_deleted=0", (contract_id,)).fetchone()
        if not c:
            raise HTTPException(status_code=404, detail="Kontrak tidak ditemukan.")
        emp = _employee_in_scope(conn, actor, c["employee_id"])
        start, end = validate_period(payload.get("start_date", c["start_date"]), payload.get("end_date", c["end_date"]))
        new = {"contract_number": str(payload.get("contract_number", c["contract_number"]) or "").strip()[:100],
               "start_date": start, "end_date": end, "notes": str(payload.get("notes", c["notes"]) or "").strip()[:1000],
               "compensation_amount": _clean_compensation(payload["compensation_amount"]) if "compensation_amount" in payload else c["compensation_amount"],
               "compensation_paid_at": str(payload.get("compensation_paid_at", c["compensation_paid_at"]) or "")}
        if new["compensation_paid_at"] and not _valid_date_text(new["compensation_paid_at"]):
            raise HTTPException(status_code=400, detail="Tanggal bayar kompensasi harus berformat YYYY-MM-DD.")
        if "link_url" in payload:
            if c["stored_name"] and not c["link_url"]:
                raise HTTPException(status_code=400, detail="Kontrak ini berupa PDF; tambahkan kontrak baru untuk memakai tautan.")
            new["link_url"] = validate_https_link(payload["link_url"], 2000, "Tautan PKWT")
        changes = _diff(c, new, new.keys())
        if changes:
            conn.execute(f"UPDATE pkwt_contracts SET {', '.join(f'{k}=?' for k in new)}, updated_at=? WHERE id=?", [*new.values(), utc_now(), contract_id])
            if "link_url" in changes:
                _set_doc_meta(conn, "pkwt", contract_id, link_key=link_key(new["link_url"]))
            if "start_date" in changes or "end_date" in changes:
                ds = str(payload.get("date_source") or "manual")
                _set_doc_meta(conn, "pkwt", contract_id, date_source=ds if ds in DATE_SOURCES else "manual",
                              read_status="ok" if ds in ("auto", "ocr") else "", read_note="")
            record_history(conn, emp["id"], actor, "pkwt_updated", changes)
            write_audit(conn, actor, "pkwt_contract_updated", {"employee": emp["employee_name"], "fields": sorted(changes)}, "employee", emp["id"])
    return {"ok": True, "changed": sorted(changes)}


@router.delete("/api/v1/pkwt/contracts/{contract_id}", dependencies=[Depends(auth)])
def delete_pkwt_contract(contract_id: str, request: Request = None):
    actor = principal_of(request) or {}
    with db() as conn:
        c = conn.execute("SELECT * FROM pkwt_contracts WHERE id=? AND is_deleted=0", (contract_id,)).fetchone()
        if not c:
            raise HTTPException(status_code=404, detail="Kontrak tidak ditemukan atau sudah dihapus.")
        emp = _employee_in_scope(conn, actor, c["employee_id"])
        conn.execute("UPDATE pkwt_contracts SET is_deleted=1, deleted_at=?, deleted_by=?, updated_at=? WHERE id=?",
                     (utc_now(), actor.get("username", ""), utc_now(), contract_id))
        record_history(conn, emp["id"], actor, "pkwt_deleted", {"pkwt": [c["contract_number"] or c["link_url"][:120] or c["original_name"], ""]})
        write_audit(conn, actor, "pkwt_contract_deleted", {"employee": emp["employee_name"], "number": c["contract_number"]}, "employee", emp["id"])
    return {"ok": True, "id": contract_id, "restore_days": PKHL_PURGE_DAYS}


@router.post("/api/v1/pkwt/contracts/{contract_id}/restore", dependencies=[Depends(auth)])
def restore_pkwt_contract(contract_id: str, request: Request = None):
    actor = principal_of(request) or {}
    with db() as conn:
        c = conn.execute("SELECT * FROM pkwt_contracts WHERE id=? AND is_deleted=1", (contract_id,)).fetchone()
        if not c:
            raise HTTPException(status_code=404, detail="Kontrak terhapus tidak ditemukan.")
        if str(c["stored_name"]).startswith("purged:"):
            raise HTTPException(status_code=409, detail="File PDF kontrak ini sudah dibersihkan permanen dan tidak dapat dipulihkan.")
        emp = _employee_in_scope(conn, actor, c["employee_id"])
        conn.execute("UPDATE pkwt_contracts SET is_deleted=0, deleted_at='', deleted_by='', updated_at=? WHERE id=?", (utc_now(), contract_id))
        record_history(conn, emp["id"], actor, "pkwt_restored", {"pkwt": ["", c["contract_number"] or c["link_url"][:120] or c["original_name"]]})
        write_audit(conn, actor, "pkwt_contract_restored", {"employee": emp["employee_name"]}, "employee", emp["id"])
    return {"ok": True}


@router.get("/api/v1/pkwt/contracts/{contract_id}/file", dependencies=[Depends(auth)])
def download_pkwt_contract(contract_id: str, request: Request = None):
    actor = principal_of(request) or {}
    with db() as conn:
        c = conn.execute("SELECT * FROM pkwt_contracts WHERE id=? AND is_deleted=0", (contract_id,)).fetchone()
        if not c:
            raise HTTPException(status_code=404, detail="Kontrak tidak ditemukan.")
        emp = _employee_in_scope(conn, actor, c["employee_id"])
        write_audit(conn, actor, "pkwt_downloaded", {"employee": emp["employee_name"], "kind": "link" if c["link_url"] else "pdf"}, "employee", emp["id"])
    if c["link_url"]:
        return {"kind": "link", "link_url": c["link_url"]}
    path = PKWT_DIR / c["stored_name"]
    if not c["stored_name"] or not path.is_file():
        raise HTTPException(status_code=404, detail="File PDF tidak ditemukan di penyimpanan.")
    return FileResponse(path, media_type="application/pdf", filename=c["original_name"] or "PKWT.pdf")


@router.put("/api/v1/pkwt/{employee_id}", dependencies=[Depends(auth)])
def set_pkwt_link(employee_id: str, payload: dict[str, Any], request: Request = None):
    """Kompatibel V51: isi/ganti tautan PKWT. V54: tidak lagi menimpa — tautan baru menjadi kontrak baru, tautan lama
    tetap di riwayat. link_url kosong = hapus (sementara, bisa dipulihkan) kontrak yang sedang berlaku."""
    raw = str(payload.get("link_url") or "").strip()
    actor = principal_of(request) or {}
    with db() as conn:
        emp = _employee_in_scope(conn, actor, employee_id)
        if emp["employment_type"] != "Reguler":
            raise HTTPException(status_code=400, detail="PKWT hanya untuk karyawan berposisi Reguler. Ubah posisi karyawan terlebih dahulu.")
        if not raw:
            info = pkwt_info_map(conn).get(employee_id)
            if info and info["current"]:
                c = info["current"]
                conn.execute("UPDATE pkwt_contracts SET is_deleted=1, deleted_at=?, deleted_by=?, updated_at=? WHERE id=?",
                             (utc_now(), actor.get("username", ""), utc_now(), c["id"]))
                record_history(conn, employee_id, actor, "pkwt_deleted", {"pkwt": [c["link_url"][:120] or c["contract_number"], ""]})
                write_audit(conn, actor, "pkwt_link_cleared", {"employee": emp["employee_name"]}, "employee", employee_id)
            return {"ok": True, "id": employee_id, "link_url": "", "updated_at": None}
        doc_id = _add_pkwt_contract(conn, actor, emp, link_url=raw, contract_number=str(payload.get("contract_number") or ""),
                                    start_date=str(payload.get("start_date") or ""), end_date=str(payload.get("end_date") or ""),
                                    notes="Input manual dari halaman PKWT", source="Halaman PKWT")
        if doc_id:
            write_audit(conn, actor, "pkwt_link_set", {"employee": emp["employee_name"]}, "employee", employee_id)
    return {"ok": True, "id": employee_id, "link_url": raw, "contract_id": doc_id, "updated_at": utc_now()}
