"""Endpoint HTTP domain absensi_ocr. Logika ada di modul service domain ini."""
from __future__ import annotations

import logging
import re
from typing import Any

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse

from app.core.config import DATA_DIR
from app.core.database import db
from app.core.files import safe_filename
from app.domains.absensi_ocr import engine as _aocr
from app.domains.absensi_ocr import store as _aostore
from app.domains.absensi_ocr.service import (
    _ABSEN_OCR_SLOTS,
    ABSEN_OCR_LANG,
    ABSEN_OCR_RETENTION_DAYS,
    _absen_ocr_guard,
    _absen_ocr_http,
    _absen_ocr_row,
    _absen_ocr_site,
)
from app.domains.auth.service import ENDPOINT_ACCESS, auth, principal_of, write_audit
from app.domains.jobs.service import start_job

router = APIRouter()

@router.get("/api/v1/absensi-ocr/status", dependencies=[Depends(auth)])
def absen_ocr_status():
    """Keadaan mesin OCR (PaddleOCR) di server."""
    return {**_aocr.status(ABSEN_OCR_LANG), "retention_days": ABSEN_OCR_RETENTION_DAYS, "max_upload": _aostore.MAX_UPLOAD_FILES}


@router.get("/api/v1/absensi-ocr/images", dependencies=[Depends(auth)])
def absen_ocr_list(module: str, scope: str = "", request: Request = None):
    actor = principal_of(request) or {}
    with db() as conn:
        _absen_ocr_guard(conn, actor, module, scope, "view")
        return {"items": _aostore.list_images(conn, module, scope)}


@router.post("/api/v1/absensi-ocr/images", dependencies=[Depends(auth)])
async def absen_ocr_upload(request: Request, module: str = Form(...), scope: str = Form(""), site: str = Form(""),
                           images: list[UploadFile] = File(...)):
    """Unggah 1..8 gambar PNG/JPEG. Gambar yang sama (hash identik) di proyek yang sama dilewati."""
    actor = principal_of(request) or {}
    if not images or len(images) > _aostore.MAX_UPLOAD_FILES:
        raise HTTPException(status_code=400, detail=f"Pilih 1 sampai {_aostore.MAX_UPLOAD_FILES} gambar.")
    raws = []
    for f in images:
        raw = await f.read(_aostore.MAX_IMAGE_BYTES + 1)
        raws.append((safe_filename(f.filename or "gambar"), raw))
    out: list[dict[str, Any]] = []
    with db() as conn:
        _absen_ocr_guard(conn, actor, module, scope, "edit")
        for name, raw in raws:
            try:
                out.append(_aostore.add_image(conn, DATA_DIR, module, scope, site or _absen_ocr_site(conn, module, scope), name, raw,
                                              actor.get("username", "")))
            except _aostore.StoreError as exc:
                out.append({"filename": name, "error": str(exc)})
        added = sum(1 for x in out if x.get("id") and not x.get("duplicate"))
        write_audit(conn, actor, "absen_ocr_uploaded", {"module": module, "scope": scope, "files": len(raws), "added": added,
                                                        "duplicates": sum(1 for x in out if x.get("duplicate"))})
    return {"items": out}


@router.get("/api/v1/absensi-ocr/images/{image_id}", dependencies=[Depends(auth)])
def absen_ocr_detail(image_id: str, request: Request = None):
    actor = principal_of(request) or {}
    with db() as conn:
        _absen_ocr_row(conn, actor, image_id, "view")
        return _aostore.get_image(conn, image_id)


@router.get("/api/v1/absensi-ocr/images/{image_id}/file", dependencies=[Depends(auth)])
def absen_ocr_file(image_id: str, request: Request = None):
    actor = principal_of(request) or {}
    with db() as conn:
        row = _absen_ocr_row(conn, actor, image_id, "view")
        try:
            path = _aostore.image_path(DATA_DIR, row)
        except _aostore.StoreError as exc:
            raise _absen_ocr_http(exc)
    if not path.is_file():
        raise HTTPException(status_code=404, detail="File gambar tidak ditemukan.")
    return FileResponse(path, media_type="image/png" if path.suffix == ".png" else "image/jpeg",
                        headers={"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"})


@router.post("/api/v1/absensi-ocr/read", dependencies=[Depends(auth)])
def absen_ocr_read(payload: dict[str, Any], request: Request = None):
    """Baca 1..8 gambar dengan OCR → job. ``roster`` = [{id, nama}] karyawan proyek (untuk pencocokan nama)."""
    actor = principal_of(request) or {}
    module, scope = str(payload.get("module") or ""), str(payload.get("scope") or "")
    ids = [str(i) for i in (payload.get("ids") or []) if re.fullmatch(r"[0-9a-f]{32}", str(i))][:_aostore.MAX_UPLOAD_FILES]
    if not ids:
        raise HTTPException(status_code=400, detail="Pilih gambar yang akan dibaca.")
    force_date = str(payload.get("tanggal") or "")
    if force_date and not re.fullmatch(r"\d{4}-\d{2}-\d{2}", force_date):
        raise HTTPException(status_code=400, detail="Format tanggal harus YYYY-MM-DD.")
    roster = _aostore.sanitize_roster(payload.get("roster"))
    st = _aocr.status(ABSEN_OCR_LANG)
    if not st["installed"]:
        raise HTTPException(status_code=503, detail=st["message"])
    with db() as conn:
        _absen_ocr_guard(conn, actor, module, scope, "edit")
        for i in ids:  # semua gambar harus milik proyek ini
            row = _absen_ocr_row(conn, actor, i, "edit")
            if row["module"] != module or row["scope"] != scope:
                raise HTTPException(status_code=404, detail="Gambar tidak ditemukan.")
    lang = st["lang"]

    def work(p: Any) -> dict[str, Any]:
        p.stage(1, 2, "Membaca gambar dengan OCR", items=len(ids), unit="gambar")
        results: list[dict[str, Any]] = []
        for image_id in ids:
            p.check_cancel()
            try:
                with _ABSEN_OCR_SLOTS:
                    with db() as conn:
                        img = _aostore.read_image(conn, DATA_DIR, image_id, roster, lang, force_date)
                results.append({"id": image_id, "ok": True, "rows": img.get("rows", 0), "perlu_review": img.get("perlu_review", 0),
                                "tanggal": img.get("tanggal", "")})
            except _aostore.StoreError as exc:
                p.error(f"{exc}", row=image_id[:8])
                results.append({"id": image_id, "ok": False, "error": str(exc)})
            except Exception:  # noqa: BLE001 — satu gambar gagal tidak boleh menghentikan yang lain
                logging.getLogger("shelter").exception("OCR absensi gagal untuk %s", image_id)
                p.error("Gagal membaca gambar (kesalahan tak terduga, lihat log server).", row=image_id[:8])
                results.append({"id": image_id, "ok": False, "error": "Gagal membaca gambar."})
            p.tick()
        p.stage(2, 2, "Menyimpan hasil")
        with db() as conn:
            write_audit(conn, actor, "absen_ocr_read", {"module": module, "scope": scope, "images": len(ids),
                                                        "ok": sum(1 for r in results if r["ok"]),
                                                        "rows": sum(r.get("rows", 0) for r in results if r["ok"])})
        return {"results": results}
    return start_job("absen_ocr_read", actor, work)


@router.put("/api/v1/absensi-ocr/images/{image_id}", dependencies=[Depends(auth)])
def absen_ocr_save(image_id: str, payload: dict[str, Any], request: Request = None):
    """Simpan koreksi sementara (tanggal + baris)."""
    actor = principal_of(request) or {}
    with db() as conn:
        _absen_ocr_row(conn, actor, image_id, "edit")
        try:
            return _aostore.save_edits(conn, image_id, str(payload.get("tanggal") or ""), payload.get("rows"))
        except _aostore.StoreError as exc:
            raise _absen_ocr_http(exc)


@router.post("/api/v1/absensi-ocr/images/{image_id}/confirm", dependencies=[Depends(auth)])
def absen_ocr_confirm(image_id: str, payload: dict[str, Any], request: Request = None):
    """Tandai sudah dicek. Penulisan ke absensi modul dilakukan di browser (modul yang memegang datanya); di sini hanya
    status gambar, koreksi akhir, dan alias ejaan nama."""
    actor = principal_of(request) or {}
    with db() as conn:
        _absen_ocr_row(conn, actor, image_id, "edit")
        try:
            written = payload.get("written")
            res = _aostore.confirm(conn, image_id, str(payload.get("tanggal") or ""), payload.get("rows"),
                                   actor.get("username", ""), int(written) if isinstance(written, (int, float)) else None)
        except _aostore.StoreError as exc:
            raise _absen_ocr_http(exc)
        write_audit(conn, actor, "absen_ocr_confirmed", {"module": res["image"]["module"], "scope": res["image"]["scope"],
                                                         "tanggal": res["image"]["tanggal"], "rows": res["rows"],
                                                         "written": written if isinstance(written, (int, float)) else None,
                                                         "aliases": res["aliases"]})
        return res


@router.delete("/api/v1/absensi-ocr/images/{image_id}", dependencies=[Depends(auth)])
def absen_ocr_delete(image_id: str, request: Request = None):
    actor = principal_of(request) or {}
    with db() as conn:
        _absen_ocr_row(conn, actor, image_id, "edit")
        try:
            info = _aostore.delete_image(conn, DATA_DIR, image_id)
        except _aostore.StoreError as exc:
            raise _absen_ocr_http(exc)
        write_audit(conn, actor, "absen_ocr_deleted", {"module": info["module"], "scope": info["scope"]})
    return {"ok": True}

ENDPOINT_ACCESS.update({
    "absen_ocr_status": (("salaryModule", "jntModule"), "view"), "absen_ocr_list": (("salaryModule", "jntModule"), "view"),
    "absen_ocr_detail": (("salaryModule", "jntModule"), "view"), "absen_ocr_file": (("salaryModule", "jntModule"), "view"),
    "absen_ocr_upload": (("salaryModule", "jntModule"), "edit"), "absen_ocr_read": (("salaryModule", "jntModule"), "edit"),
    "absen_ocr_save": (("salaryModule", "jntModule"), "edit"), "absen_ocr_confirm": (("salaryModule", "jntModule"), "edit"),
    "absen_ocr_delete": (("salaryModule", "jntModule"), "edit"),
})
