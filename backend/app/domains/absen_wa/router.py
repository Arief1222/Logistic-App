"""Endpoint HTTP domain absen_wa. Logika ada di modul service domain ini."""
from __future__ import annotations

import re
from typing import Any

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, JSONResponse
from starlette.concurrency import run_in_threadpool

from app.core.config import DATA_DIR
from app.core.database import db
from app.domains.absen_wa import rekap as _rekap
from app.domains.absen_wa import store as _wastore
from app.domains.absen_wa.service import (
    _WA_MENUS,
    ABSEN_WA_RETENTION_DAYS,
    ABSEN_WA_TZ,
    EXTENSION_ZIP,
    _wa_http,
    _wa_key,
    _wa_ocr_batch,
    _wa_sites,
    connect_code,
    server_url,
)
from app.domains.absensi_ocr import engine as _aocr
from app.domains.absensi_ocr.service import _ABSEN_OCR_SLOTS, ABSEN_OCR_LANG, _absen_ocr_guard, _absen_ocr_site
from app.domains.auth.service import ENDPOINT_ACCESS, OWNER_ONLY_ENDPOINTS, auth, principal_of, write_audit
from app.domains.jobs.service import start_job
from app.domains.projects.module_store import normalize_site

router = APIRouter()

# ---------------------------------------------------------------------------- extension (kunci)
@router.get("/api/v1/absen-wa/ping")
def absen_wa_ping(request: Request):
    with db() as conn:
        row = _wa_key(conn, request)
    return {"ok": True, "name": row["name"], "site": row["site"], "server": "Monitoring Center"}


@router.post("/api/v1/absen-wa/ingest")
async def absen_wa_ingest(request: Request, metadata: str = Form(...), photo: UploadFile | None = File(None)):
    raw = None
    if photo is not None:
        raw = await photo.read(_wastore.MAX_PHOTO_BYTES + 1)
        if len(raw) > _wastore.MAX_PHOTO_BYTES:
            raise HTTPException(status_code=413, detail="Foto melebihi 10 MB")
    try:
        meta = _wastore.parse_metadata(metadata.encode("utf-8"))
    except _wastore.StoreError as exc:
        raise _wa_http(exc)

    def work() -> dict[str, Any]:
        with db() as conn:
            key = _wa_key(conn, request)
            try:
                return _wastore.ingest(conn, DATA_DIR, key, meta, raw or None, ABSEN_WA_TZ)
            except _wastore.StoreError as exc:
                raise _wa_http(exc)
    res = await run_in_threadpool(work)
    return JSONResponse(status_code=200 if res["status"] == "duplicate" else 201, content={"ok": True, **res})


@router.get("/api/v1/absen-wa/status", dependencies=[Depends(auth)])
def absen_wa_status(request: Request = None):
    actor = principal_of(request) or {}
    with db() as conn:
        sc, sp = _wastore._site_clause(_wa_sites(actor))
        counts = {r["k"]: r["n"] for r in conn.execute(f"SELECT m.kind AS k, COUNT(*) AS n FROM wa_messages m WHERE 1=1{sc} GROUP BY m.kind", sp)}
        pending = conn.execute(f"SELECT COUNT(*) FROM wa_messages m WHERE m.ocr_status='pending'{sc}", sp).fetchone()[0]
        keys = conn.execute("SELECT COUNT(*) FROM wa_ext_keys WHERE revoked_at=''").fetchone()[0]
        last = conn.execute(f"SELECT MAX(received_at) FROM wa_messages m WHERE 1=1{sc}", sp).fetchone()[0]
    return {"ocr": _aocr.status(ABSEN_OCR_LANG), "tesseract": _aocr.status(ABSEN_OCR_LANG), "counts": counts, "ocr_pending": pending, "active_keys": keys, "last_received": last or "",
            "retention_days": ABSEN_WA_RETENTION_DAYS, "extension_available": EXTENSION_ZIP.is_file(),
            "server_url": server_url(request),
            "is_owner": bool(actor.get("is_owner"))}


@router.get("/api/v1/absen-wa/messages", dependencies=[Depends(auth)])
def absen_wa_messages(kind: str = "", date_from: str = "", date_to: str = "", group: str = "", state: str = "", q: str = "",
                      limit: int = 200, offset: int = 0, request: Request = None):
    actor = principal_of(request) or {}
    for v in (date_from, date_to):
        if v and not re.fullmatch(r"\d{4}-\d{2}-\d{2}", v):
            raise HTTPException(status_code=400, detail="Format tanggal harus YYYY-MM-DD.")
    if kind and kind not in _wastore.KINDS and kind != "lainnya":
        raise HTTPException(status_code=400, detail="Jenis pesan tidak valid.")
    with db() as conn:
        return _wastore.list_messages(conn, _wa_sites(actor), kind, date_from, date_to, group[:120], state, q[:80], limit, offset)


@router.get("/api/v1/absen-wa/messages/{message_id}/photo", dependencies=[Depends(auth)])
def absen_wa_photo(message_id: str, request: Request = None):
    actor = principal_of(request) or {}
    with db() as conn:
        try:
            row = _wastore.get_message(conn, message_id, _wa_sites(actor))
            path = _wastore.photo_path(DATA_DIR, row)
        except _wastore.StoreError as exc:
            raise _wa_http(exc)
    if not path.is_file():
        raise HTTPException(status_code=404, detail="File foto tidak ditemukan (mungkin sudah dihapus otomatis).")
    return FileResponse(path, media_type=row["photo_mime"] or "image/jpeg",
                        headers={"Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff"})


@router.post("/api/v1/absen-wa/messages/review", dependencies=[Depends(auth)])
def absen_wa_review(payload: dict[str, Any], request: Request = None):
    """Abaikan / kembalikan foto (mis. foto bukan absen)."""
    actor = principal_of(request) or {}
    ids = [str(i) for i in (payload.get("ids") or [])][:500]
    with db() as conn:
        try:
            n = _wastore.set_review(conn, ids, str(payload.get("review") or ""), _wa_sites(actor))
        except _wastore.StoreError as exc:
            raise _wa_http(exc)
        write_audit(conn, actor, "absen_wa_review", {"messages": n, "review": payload.get("review")})
    return {"ok": True, "updated": n}


@router.post("/api/v1/absen-wa/ocr", dependencies=[Depends(auth)])
def absen_wa_ocr(payload: dict[str, Any], request: Request = None):
    """Baca stempel waktu foto sekarang (job, progres X/N). ``ids`` kosong = semua foto yang belum dibaca. ``retry`` = baca ulang."""
    actor = principal_of(request) or {}
    st = _aocr.status(ABSEN_OCR_LANG)
    if not st["installed"]:
        raise HTTPException(status_code=503, detail=st["message"])
    ids = [str(i) for i in (payload.get("ids") or []) if re.fullmatch(r"[0-9a-f]{32}", str(i))][:500]
    with db() as conn:
        sites = _wa_sites(actor)
        for i in ids:
            try:
                _wastore.get_message(conn, i, sites)
            except _wastore.StoreError as exc:
                raise _wa_http(exc)
        if ids and payload.get("retry"):
            _wastore.retry_ocr(conn, ids)
        if not ids:
            sc, sp = _wastore._site_clause(sites)
            ids = [r["id"] for r in conn.execute(
                f"SELECT m.id FROM wa_messages m WHERE m.ocr_status='pending' AND m.photo_file<>''{sc} ORDER BY m.received_at LIMIT 500", sp)]
    if not ids:
        return {"ok": True, "job_id": None, "result": {}}

    def work(p: Any) -> dict[str, Any]:
        p.stage(1, 1, "Membaca stempel waktu foto", items=len(ids), unit="foto")
        res = _wa_ocr_batch(ids, p)
        with db() as conn:
            write_audit(conn, actor, "absen_wa_ocr", {"photos": len(ids), **res})
        return {"result": res}
    return start_job("absen_wa_ocr", actor, work)


@router.post("/api/v1/absen-wa/preview", dependencies=[Depends(auth)])
def absen_wa_preview(payload: dict[str, Any], request: Request = None):
    """Usulan per foto untuk satu proyek. ``roster`` = [{id, nama, nik, tipe}] karyawan proyek dari modul."""
    actor = principal_of(request) or {}
    module, scope = str(payload.get("module") or ""), str(payload.get("scope") or "")
    with db() as conn:
        _absen_ocr_guard(conn, actor, module, scope, "view")
        # site proyek ditentukan server (bukan klien) → foto site lain tidak bisa diminta
        site = _absen_ocr_site(conn, module, scope)
        try:
            return _wastore.preview(conn, module, scope, site, str(payload.get("start") or ""), str(payload.get("end") or ""),
                                    _wastore.sanitize_roster(payload.get("roster")), _wa_sites(actor),
                                    str(payload.get("tanggal") or ""), str(payload.get("group") or "")[:120],
                                    bool(payload.get("include_done")), alias_site=str(payload.get("site") or "")[:120])
        except _wastore.StoreError as exc:
            raise _wa_http(exc)


@router.post("/api/v1/absen-wa/links", dependencies=[Depends(auth)])
def absen_wa_links(payload: dict[str, Any], request: Request = None):
    """Catat foto yang sudah ditulis modul ke absensinya (dipanggil setelah adaptor modul berhasil menulis)."""
    actor = principal_of(request) or {}
    module, scope = str(payload.get("module") or ""), str(payload.get("scope") or "")
    with db() as conn:
        _absen_ocr_guard(conn, actor, module, scope, "edit")
        site = str(payload.get("site") or "")[:120] or _absen_ocr_site(conn, module, scope)  # site alias (sama dengan Absen OCR)
        try:
            res = _wastore.record_links(conn, module, scope, site, payload.get("items"), actor.get("username", ""), _wa_sites(actor))
        except _wastore.StoreError as exc:
            raise _wa_http(exc)
        write_audit(conn, actor, "absen_wa_applied", {"module": module, "scope": scope, "linked": res["linked"],
                                                      "skipped": len(res["skipped"]), "aliases": res["aliases"]})
    return res


@router.delete("/api/v1/absen-wa/links/{message_id}", dependencies=[Depends(auth)])
def absen_wa_unlink(message_id: str, request: Request = None):
    """Lepas tanda 'sudah dimasukkan' (absensi di modul tidak diubah; batalkan di modul bila perlu)."""
    actor = principal_of(request) or {}
    with db() as conn:
        link = conn.execute("SELECT module, scope FROM wa_links WHERE message_id=?", (message_id,)).fetchone()
        if link:
            _absen_ocr_guard(conn, actor, link["module"], link["scope"], "edit")
        try:
            info = _wastore.unlink(conn, message_id, _wa_sites(actor))
        except _wastore.StoreError as exc:
            raise _wa_http(exc)
        write_audit(conn, actor, "absen_wa_unlinked", {"module": info["module"], "scope": info["scope"], "tanggal": info["tanggal"]})
    return {"ok": True, **info}


# ---------------------------------------------------------------------------- kunci extension (akun kunci)
@router.get("/api/v1/absen-wa/keys", dependencies=[Depends(auth)])
def absen_wa_keys_list():
    with db() as conn:
        return {"items": _wastore.list_keys(conn)}


@router.post("/api/v1/absen-wa/keys", dependencies=[Depends(auth)])
def absen_wa_keys_create(payload: dict[str, Any], request: Request = None):
    actor = principal_of(request) or {}
    site = normalize_site(payload.get("site")) if payload.get("site") else ""
    with db() as conn:
        if site and not conn.execute("SELECT 1 FROM employee_sites WHERE normalized_name=?", (site.casefold(),)).fetchone():
            raise HTTPException(status_code=400, detail="Site tidak dikenal. Pilih dari folder site Master Data.")
        try:
            res = _wastore.create_key(conn, str(payload.get("name") or ""), site, actor.get("username", ""))
        except _wastore.StoreError as exc:
            raise _wa_http(exc)
        write_audit(conn, actor, "absen_wa_key_created", {"name": res["name"], "site": res["site"], "prefix": res["prefix"]}, "wa_key", res["id"])
    server = server_url(request)
    return {**res, "server": server, "connect_code": connect_code(server, res["key"])}


@router.delete("/api/v1/absen-wa/keys/{key_id}", dependencies=[Depends(auth)])
def absen_wa_keys_revoke(key_id: str, request: Request = None):
    actor = principal_of(request) or {}
    with db() as conn:
        try:
            res = _wastore.revoke_key(conn, key_id)
        except _wastore.StoreError as exc:
            raise _wa_http(exc)
        write_audit(conn, actor, "absen_wa_key_revoked", {"name": res["name"]}, "wa_key", res["id"])
    return {"ok": True}


@router.get("/api/v1/absen-wa/extension.zip", dependencies=[Depends(auth)])
def absen_wa_extension_zip():
    if not EXTENSION_ZIP.is_file():
        raise HTTPException(status_code=404, detail="Paket extension belum ada di server. Jalankan: cd extension-absen-wa && npm install && npm run zip, lalu salin .output/*-chrome.zip ke backend/static/extension/monitoring-center-absen-wa.zip")
    return FileResponse(EXTENSION_ZIP, media_type="application/zip", filename=EXTENSION_ZIP.name)


# ---------------------------------------------------------------------------- 2.0.2: Rekap Permintaan & status extension
MAX_REKAP_IMAGE = 10 * 1024 * 1024


def _rekap_http(exc: Exception) -> HTTPException:
    return HTTPException(status_code=getattr(exc, "status", 400), detail=str(exc))


async def _read_image(image: UploadFile) -> bytes:
    raw = await image.read(MAX_REKAP_IMAGE + 1)
    if len(raw) > MAX_REKAP_IMAGE:
        raise HTTPException(status_code=413, detail="Gambar melebihi 10 MB.")
    if not raw:
        raise HTTPException(status_code=400, detail="Gambar kosong.")
    return raw


def _ocr_words(raw: bytes) -> dict[str, Any]:
    """PaddleOCR → kata + posisi (format sama dengan Tesseract.js lama, dipakai parser tabel kuota)."""
    from app.core import ocr as core_ocr

    if not core_ocr.installed():
        raise HTTPException(status_code=503, detail=core_ocr.status()["message"])
    with _ABSEN_OCR_SLOTS:
        try:
            return core_ocr.read_words(raw)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))
        except core_ocr.OcrUnavailable as exc:
            raise HTTPException(status_code=503, detail=str(exc))


@router.post("/api/v1/absen-wa/rekap/ocr")
async def absen_wa_rekap_ocr_ext(request: Request, image: UploadFile = File(...)):
    """Extension: baca gambar tabel kuota dengan PaddleOCR di server."""
    raw = await _read_image(image)

    def work() -> dict[str, Any]:
        with db() as conn:
            _wa_key(conn, request)
        return _ocr_words(raw)
    return {"ok": True, "res": await run_in_threadpool(work)}


@router.post("/api/v1/absen-wa/rekap/sync")
def absen_wa_rekap_sync(payload: dict[str, Any], request: Request):
    """Extension: kirim permintaan teks & tabel kuota yang terbaca di WhatsApp Web."""
    with db() as conn:
        key = _wa_key(conn, request)
        try:
            a = _rekap.upsert_requests(conn, payload.get("items") or [], site=key["site"], key_id=key["id"])
            b = _rekap.upsert_tables(conn, payload.get("tables") or [], site=key["site"], key_id=key["id"])
        except _rekap.RekapError as exc:
            raise _rekap_http(exc)
    return {"ok": True, "items": a, "tables": b}


@router.post("/api/v1/absen-wa/heartbeat")
def absen_wa_heartbeat(payload: dict[str, Any], request: Request):
    """Extension: status terakhir (grup dipantau, antrian, jumlah pesan) — tampil di tab Ringkasan dashboard."""
    with db() as conn:
        key = _wa_key(conn, request)
        try:
            st = _rekap.save_heartbeat(conn, key["id"], payload)
        except _rekap.RekapError as exc:
            raise _rekap_http(exc)
    return {"ok": True, "status": st}


@router.get("/api/v1/absen-wa/extensions", dependencies=[Depends(auth)])
def absen_wa_extensions(request: Request = None):
    actor = principal_of(request) or {}
    with db() as conn:
        return {"items": _rekap.list_extensions(conn, _wa_sites(actor))}


@router.get("/api/v1/absen-wa/rekap", dependencies=[Depends(auth)])
def absen_wa_rekap_list(date_from: str = "", date_to: str = "", chat: str = "", status: str = "", q: str = "",
                        request: Request = None):
    actor = principal_of(request) or {}
    with db() as conn:
        try:
            return _rekap.list_rekap(conn, _wa_sites(actor), date_from=date_from, date_to=date_to, chat=chat[:120],
                                     status=status, q=q[:80])
        except _rekap.RekapError as exc:
            raise _rekap_http(exc)


@router.post("/api/v1/absen-wa/rekap/status", dependencies=[Depends(auth)])
def absen_wa_rekap_status(payload: dict[str, Any], request: Request = None):
    actor = principal_of(request) or {}
    cat = payload.get("catatan")
    with db() as conn:
        try:
            n = _rekap.set_status(conn, payload.get("ids"), str(payload.get("status") or ""), None if cat is None else str(cat),
                                  actor.get("username", ""), _wa_sites(actor))
        except _rekap.RekapError as exc:
            raise _rekap_http(exc)
        write_audit(conn, actor, "rekap_permintaan_status", {"n": n, "status": payload.get("status")}, "wa_rekap", "")
    return {"ok": True, "updated": n}


@router.post("/api/v1/absen-wa/rekap/delete", dependencies=[Depends(auth)])
def absen_wa_rekap_delete(payload: dict[str, Any], request: Request = None):
    actor = principal_of(request) or {}
    with db() as conn:
        a = _rekap.delete_requests(conn, payload.get("ids") or [], _wa_sites(actor))
        b = _rekap.delete_tables(conn, payload.get("table_ids") or [], _wa_sites(actor))
        write_audit(conn, actor, "rekap_permintaan_dihapus", {"permintaan": a, "tabel": b}, "wa_rekap", "")
    return {"ok": True, "deleted": a, "deleted_tables": b}


@router.get("/api/v1/absen-wa/rekap/export", dependencies=[Depends(auth)])
def absen_wa_rekap_export(date_from: str = "", date_to: str = "", chat: str = "", status: str = "", q: str = "",
                          request: Request = None):
    """Excel: lembar Permintaan + lembar Kuota gambar (satu baris per gateway/shift/vendor, kolom Senin–Minggu)."""
    import io as _io

    from fastapi.responses import Response
    from openpyxl import Workbook
    from openpyxl.styles import Font, PatternFill
    from openpyxl.utils import get_column_letter

    actor = principal_of(request) or {}
    with db() as conn:
        try:
            data = _rekap.list_rekap(conn, _wa_sites(actor), date_from=date_from, date_to=date_to, chat=chat[:120],
                                     status=status, q=q[:80], limit=5000)
        except _rekap.RekapError as exc:
            raise _rekap_http(exc)
    wb = Workbook()
    head_font, head_fill = Font(bold=True, color="FFFFFF"), PatternFill("solid", fgColor="17365D")

    def sheet(ws: Any, header: list[str], rows: list[list[Any]], widths: list[int]) -> None:
        ws.append(header)
        for c in ws[1]:
            c.font, c.fill = head_font, head_fill
        for r in rows:
            ws.append(r)
        for i, w in enumerate(widths, 1):
            ws.column_dimensions[get_column_letter(i)].width = w
        ws.freeze_panes = "A2"
        ws.auto_filter.ref = ws.dimensions

    ws = wb.active
    ws.title = "Permintaan"
    sheet(ws, ["Tanggal", "Project", "Shift", "Jam", "Jumlah", "Jenis", "Status", "Catatan", "Pengirim", "Chat", "Waktu kirim", "Pesan"],
          [[i["tanggal"], i["project"], i["shift"], i["jam"], i["qty"], i["jenis"], i["status"], i["catatan"], i["pengirim"], i["chat"],
            (i["waktuKirim"] or "").replace("T", " ")[:16], i["teks"]] for i in data["items"]],
          [12, 22, 9, 13, 9, 7, 10, 24, 20, 24, 17, 70])
    rows = []
    for t in data["tables"]:
        for g in t["table"].get("gateways", []):
            for b in g.get("blocks", []):
                for r in b.get("rows", []):
                    vals = r.get("vals", {})
                    rows.append([(t["msgDate"] or "")[:10], g["name"], b.get("shift") or r.get("shift") or "", r.get("vendor", "")]
                                + [vals.get(d, None) for d in _rekap.DAYS] + [t["chat"]])
    sheet(wb.create_sheet("Kuota gambar"), ["Tanggal pesan", "Gateway", "Shift", "Vendor", "Senin", "Selasa", "Rabu", "Kamis",
                                            "Jumat", "Sabtu", "Minggu", "Chat"], rows, [13, 12, 14, 14, 8, 8, 8, 8, 8, 8, 8, 24])
    buf = _io.BytesIO()
    wb.save(buf)
    name = f"rekap-permintaan-{date_from or 'awal'}-sd-{date_to or 'akhir'}.xlsx"
    return Response(buf.getvalue(), media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={"Content-Disposition": f'attachment; filename="{name}"'})


@router.post("/api/v1/absen-wa/rekap/upload-ocr", dependencies=[Depends(auth)])
async def absen_wa_rekap_upload_ocr(image: UploadFile = File(...)):
    """Dashboard (seret & lepas gambar): baca gambar tabel kuota dengan PaddleOCR."""
    raw = await _read_image(image)
    return {"ok": True, "res": await run_in_threadpool(_ocr_words, raw)}


@router.post("/api/v1/absen-wa/rekap/save", dependencies=[Depends(auth)])
def absen_wa_rekap_save(payload: dict[str, Any], request: Request = None):
    """Dashboard: simpan permintaan dari teks yang ditempel / tabel kuota dari gambar yang diseret ke halaman."""
    actor = principal_of(request) or {}
    site = normalize_site(payload.get("site"))
    sites = _wa_sites(actor)
    if sites is not None and site.casefold() not in sites:
        site = sites[0] if sites else ""
    with db() as conn:
        try:
            a = _rekap.upsert_requests(conn, payload.get("items") or [], site=site, sumber="dashboard")
            b = _rekap.upsert_tables(conn, payload.get("tables") or [], site=site, sumber="dashboard",
                                     username=actor.get("username", ""))
        except _rekap.RekapError as exc:
            raise _rekap_http(exc)
        write_audit(conn, actor, "rekap_permintaan_disimpan", {"permintaan": a, "tabel": b}, "wa_rekap", "")
    return {"ok": True, "items": a, "tables": b}


ENDPOINT_ACCESS.update({
    "absen_wa_status": (_WA_MENUS, "view"), "absen_wa_messages": (_WA_MENUS, "view"), "absen_wa_photo": (_WA_MENUS, "view"),
    "absen_wa_extension_zip": (_WA_MENUS, "view"), "absen_wa_preview": (_WA_MENUS, "view"),
    "absen_wa_review": (_WA_MENUS, "edit"), "absen_wa_ocr": (_WA_MENUS, "edit"), "absen_wa_links": (_WA_MENUS, "edit"),
    "absen_wa_unlink": (_WA_MENUS, "edit"),
    "absen_wa_extensions": (_WA_MENUS, "view"), "absen_wa_rekap_list": (_WA_MENUS, "view"), "absen_wa_rekap_export": (_WA_MENUS, "view"),
    "absen_wa_rekap_status": (_WA_MENUS, "edit"), "absen_wa_rekap_delete": (_WA_MENUS, "edit"),
    "absen_wa_rekap_upload_ocr": (_WA_MENUS, "edit"), "absen_wa_rekap_save": (_WA_MENUS, "edit"),
})
OWNER_ONLY_ENDPOINTS.update({"absen_wa_keys_list", "absen_wa_keys_create", "absen_wa_keys_revoke"})
