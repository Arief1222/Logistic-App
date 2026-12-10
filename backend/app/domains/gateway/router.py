"""Endpoint HTTP domain gateway. Logika ada di modul service domain ini."""
from __future__ import annotations

import json
import re
import uuid
from io import BytesIO
from typing import Any

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import StreamingResponse
from starlette.concurrency import run_in_threadpool

from app.core.database import db, utc_now
from app.core.files import safe_filename
from app.domains.auth.service import auth, principal_of, write_audit
from app.domains.export_templates.service import _build, _period, resolve_template
from app.domains.gateway import daily_parser as _gd
from app.domains.gateway import memo_reader as _gm
from app.domains.gateway.daily_import import (
    GW_DAILY_MAX_BYTES,
    GW_DAILY_MAX_FILES,
    GW_DAILY_STAGING,
    _daily_manifest,
    _daily_plan,
    _public_daily,
    apply_gw_daily,
)
from app.domains.gateway.memo import read_memo
from app.domains.jobs.service import start_job

router = APIRouter()

# ---------------------------------------------------------------------------------------------
# V47 — Stempel foto GPS: tanggal, jam, dan koordinat. Nama karyawan tetap dari caption WhatsApp.
# ---------------------------------------------------------------------------------------------


@router.post("/api/v1/shelter/module-pull-log", dependencies=[Depends(auth)])
def log_module_pull(payload: dict[str, Any], request: Request):
    """Catat penerapan/pembatalan data Dokumentasi Shelter ke modul GW/SCM di Log Aktivitas."""
    action = "module_pull_undone" if payload.get("undo") else "module_pull_applied"
    detail = {k: payload.get(k) for k in ("module", "project", "project_label", "month", "count", "pull_id") if k in payload}
    with db() as conn:
        write_audit(conn, principal_of(request), action, detail)
    return {"ok": True}


@router.post("/api/v1/shelter/module-archive-log", dependencies=[Depends(auth)])
def log_module_archive_edit(payload: dict[str, Any], request: Request):
    """Perubahan periode arsip wajib berketerangan; dicatat di Log Aktivitas."""
    note = str(payload.get("note") or "").strip()[:300]
    if not note:
        raise HTTPException(status_code=400, detail="Keterangan perubahan arsip wajib diisi.")
    detail = {"module": str(payload.get("module") or "")[:20], "project": str(payload.get("project") or "")[:120],
              "month": str(payload.get("month") or "")[:7], "note": note}
    with db() as conn:
        write_audit(conn, principal_of(request), "archive_opened", detail)
    return {"ok": True}


@router.get("/api/v1/shelter/gw/export-attendance.xlsx", dependencies=[Depends(auth)])
def export_gw_attendance(request: Request, gw: str, month: str | None = None,
                         date_from: str | None = None, date_to: str | None = None, template_id: str | None = None):
    """Satu file Excel berisi absensi SEMUA proyek pada satu Gateway untuk satu bulan (atau rentang tanggal).
    Proyek dibaca dari config--proyekgw (relasi GW → proyek), bukan nama proyek. Hanya membaca data.
    V59: memakai template ekspor (template_id, atau default Gateway tsb.; bawaan = format V58)."""
    gw = str(gw or "").strip().upper()
    if not re.fullmatch(r"[A-Z0-9]{1,8}", gw):
        raise HTTPException(status_code=400, detail="Kode Gateway tidak valid.")
    _period(month, date_from, date_to)  # validasi parameter (pesan sama dengan V58)
    actor = principal_of(request)
    with db() as conn:
        tpl = resolve_template(conn, "gw", gw, template_id or None)
        body, stats, filename = _build(conn, actor or {}, "gw", gw, json.loads(tpl["definition_json"]), month, date_from, date_to)
        write_audit(conn, actor, "gw_attendance_exported", {"gw": gw, "month": month, "date_from": date_from, "date_to": date_to,
                                                            "template_id": tpl["id"], "template": tpl["name"], "version": tpl["version"], **stats})
    return StreamingResponse(BytesIO(body), media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                             headers={"Content-Disposition": f'attachment; filename="{filename}"', "Cache-Control": "no-store"})


@router.post("/api/v1/gw/memo/read", dependencies=[Depends(auth)])
async def gw_read_memo(file: UploadFile = File(...), request: Request = None):
    """Baca memo peakseason (PDF / foto / teks) → JSON memo untuk diperiksa di formulir. Tidak menyimpan apa pun."""
    actor = principal_of(request) or {}
    raw = await file.read(_gm.MAX_BYTES + 1)
    name = safe_filename(file.filename or "memo")
    out = await run_in_threadpool(read_memo, raw, name)
    with db() as conn:
        write_audit(conn, actor, "gw_memo_read", {"file": name, "parser": out["parser"], "text_method": out["text_method"],
                                                   "periods": len(out["memo"].get("periods") or [])})
    return out


@router.post("/api/v1/gw/daily-import", dependencies=[Depends(auth)])
async def gw_daily_import_preview(request: Request, gw: str = Form(...), files: list[UploadFile] = File(...)):
    """Unggah 1..62 file absensi harian (.xlsx) → job pratinjau. Belum ada data yang diubah."""
    actor = principal_of(request) or {}
    gw = str(gw or "").strip().upper()
    if not re.fullmatch(r"[A-Z0-9]{1,8}", gw):
        raise HTTPException(status_code=400, detail="Kode Gateway tidak valid.")
    if not files or len(files) > GW_DAILY_MAX_FILES:
        raise HTTPException(status_code=400, detail=f"Pilih 1 sampai {GW_DAILY_MAX_FILES} file .xlsx.")
    raws = []
    for f in files:
        name = safe_filename(f.filename or "absensi.xlsx")
        if not name.lower().endswith(".xlsx"):
            raise HTTPException(status_code=400, detail=f"{name}: hanya file .xlsx yang didukung.")
        raw = await f.read(GW_DAILY_MAX_BYTES + 1)
        if len(raw) > GW_DAILY_MAX_BYTES:
            raise HTTPException(status_code=413, detail=f"{name}: ukuran melebihi 10 MB.")
        raws.append((name, raw))

    def work(p: Any) -> dict[str, Any]:
        p.stage(1, 3, "Membaca file absensi", items=len(raws), unit="file")
        parsed, errors = [], []
        for name, raw in raws:
            try:
                parsed.append(_gd.parse(raw, name))
            except _gd.DailyFileError as exc:
                errors.append(f"{name}: {exc}")
                p.error(f"{name}: {exc}")
            p.tick()
        if not parsed:
            raise HTTPException(status_code=400, detail="Tidak ada file yang bisa dibaca. " + " ".join(errors[:3]))
        p.stage(2, 3, "Mencocokkan dengan Master Data", items=sum(len(x["rows"]) for x in parsed), unit="baris")
        with db() as conn:
            plan = _daily_plan(conn, gw, parsed, p)
        p.stage(3, 3, "Menyusun pratinjau")
        token = uuid.uuid4().hex
        GW_DAILY_STAGING.mkdir(parents=True, exist_ok=True)
        (GW_DAILY_STAGING / f"{token}.json").write_text(json.dumps(
            {"token": token, "owner_id": actor.get("id", ""), "gw": gw, "created_at": utc_now(), "files": parsed,
             "errors": errors}, ensure_ascii=False, default=str), encoding="utf-8")
        with db() as conn:
            write_audit(conn, actor, "gw_daily_import_previewed", {"gw": gw, "files": [n for n, _ in raws], "rows": len(plan["rows"])})
        return {"token": token, "gw": gw, "errors": errors,
                "files": [{"filename": x["filename"], "kind": x["kind"], "shift": x.get("shift", ""), "dates": x.get("dates", []),
                           "rows": len(x["rows"])} for x in parsed], **_public_daily(plan)}
    return start_job("gw_daily_preview", actor, work)


@router.post("/api/v1/gw/daily-import/apply", dependencies=[Depends(auth)])
def gw_daily_import_apply(payload: dict[str, Any], request: Request = None):
    """Terapkan pratinjau: {token, targets: {"R": prefix, "P": prefix, "K": prefix} atau {"*": prefix}} → job."""
    actor = principal_of(request) or {}
    token = str(payload.get("token") or "")
    man = _daily_manifest(token)
    if man.get("owner_id") != actor.get("id"):
        raise HTTPException(status_code=404, detail="Pratinjau tidak ditemukan.")
    targets = payload.get("targets") if isinstance(payload.get("targets"), dict) else {}
    targets = {str(k): str(v) for k, v in targets.items() if k in ("R", "P", "K", "*") and isinstance(v, str)
               and re.fullmatch(r"[a-z0-9_]{0,40}", v)}
    if not targets:
        raise HTTPException(status_code=400, detail="Pilih proyek tujuan.")

    def work(p: Any) -> dict[str, Any]:
        p.stage(1, 3, "Memeriksa pratinjau")
        with db() as conn:
            stats = apply_gw_daily(conn, actor, man, targets, p)
        p.stage(3, 3, "Selesai")
        try:
            (GW_DAILY_STAGING / f"{token}.json").unlink()
        except OSError:
            pass
        return {"ok": True, **stats}
    return start_job("gw_daily_apply", actor, work)
