"""Absensi OCR (Tesseract) untuk Gateway & SCM."""
from __future__ import annotations

import os
import threading
from datetime import datetime, timezone
from typing import Any

from fastapi import HTTPException

from app.core import dbcompat as dbapi
from app.core.config import DATA_DIR
from app.core.database import db, utc_now
from app.domains.absensi_ocr import store as _aostore
from app.domains.auth.service import require_access, write_audit
from app.domains.backup.service import _meta_get, _meta_set
from app.domains.jobs.service import V59_PERIODIC
from app.domains.projects import store as project_store
from app.domains.projects.scm_state import _scope_fn

ABSEN_OCR_LANG = os.getenv("ABSENSI_OCR_LANG", "eng").strip() or "eng"
ABSEN_OCR_RETENTION_DAYS = int(os.getenv("ABSENSI_OCR_RETENTION_DAYS", "90") or 0)
_ABSEN_OCR_SLOTS = threading.Semaphore(2)  # maksimal 2 pembacaan gambar bersamaan (PaddleOCR memakai CPU)
_ABSEN_OCR_MENU = {"scm": "jntModule", "gw": "salaryModule"}


def _absen_ocr_http(exc: Exception) -> HTTPException:
    return HTTPException(status_code=getattr(exc, "status", 400), detail=str(exc))


def _absen_ocr_site(conn: dbapi.Connection, module: str, scope: str) -> str:
    """Nama site dari lingkup proyek (untuk batas site per akun)."""
    if module == "gw":
        return project_store.gw_site_for_prefix(scope)
    r = conn.execute("SELECT site FROM projects WHERE module='jnt' AND id=?", (scope,)).fetchone()
    return str(r["site"]) if r else ""


def _absen_ocr_guard(conn: dbapi.Connection, actor: dict[str, Any], module: str, scope: str, need: str) -> None:
    """Akses menu modul (SCM = jntModule, Gateway = salaryModule) + batas site akun."""
    try:
        _aostore.check_module(module)
        _aostore.check_scope(scope)
    except _aostore.StoreError as exc:
        raise _absen_ocr_http(exc)
    require_access(actor, _ABSEN_OCR_MENU[module], need)
    site = _absen_ocr_site(conn, module, scope)
    if site and not _scope_fn(actor)(site):
        raise HTTPException(status_code=403, detail="Akun Anda tidak punya akses ke site proyek ini.")


def _absen_ocr_row(conn: dbapi.Connection, actor: dict[str, Any], image_id: str, need: str) -> dbapi.Row:
    try:
        row = _aostore.get_row(conn, image_id)
    except _aostore.StoreError as exc:
        raise _absen_ocr_http(exc)
    _absen_ocr_guard(conn, actor, row["module"], row["scope"], need)
    return row


def _absen_ocr_cleanup_tick() -> None:
    """Sekali sehari: hapus gambar absensi OCR yang lebih tua dari ABSENSI_OCR_RETENTION_DAYS (0 = tidak dihapus)."""
    if ABSEN_OCR_RETENTION_DAYS <= 0:
        return
    with db() as conn:
        last = _meta_get(conn, "last_absen_ocr_cleanup", "") or ""
    if last and (datetime.now(timezone.utc) - datetime.fromisoformat(last)).total_seconds() < 24 * 3600:
        return
    with db() as conn:
        n = _aostore.purge_older_than(conn, DATA_DIR, ABSEN_OCR_RETENTION_DAYS)
        if n:
            write_audit(conn, {"username": "sistem", "role": "system"}, "absen_ocr_purged", {"images": n, "days": ABSEN_OCR_RETENTION_DAYS})
        _meta_set(conn, "last_absen_ocr_cleanup", utc_now())


V59_PERIODIC.append(_absen_ocr_cleanup_tick)
