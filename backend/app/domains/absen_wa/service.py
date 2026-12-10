"""Absen WA: foto absen dari extension WhatsApp Web ke absensi proyek."""
from __future__ import annotations

import os
import time as _time
from datetime import datetime, timezone
from typing import Any
from zoneinfo import ZoneInfo

from fastapi import HTTPException, Request

from app.core import dbcompat as dbapi
from app.core.config import APP_DIR, DATA_DIR
from app.core.database import db, utc_now
from app.domains.absen_wa import store as _wastore
from app.domains.absensi_ocr import engine as _aocr
from app.domains.absensi_ocr.service import _ABSEN_OCR_SLOTS, ABSEN_OCR_LANG
from app.domains.auth.service import actor_sites, write_audit
from app.domains.backup.service import _meta_get, _meta_set
from app.domains.jobs.service import V59_PERIODIC

ABSEN_WA_RETENTION_DAYS = int(os.getenv("ABSEN_WA_RETENTION_DAYS", "120") or 0)
ABSEN_WA_TZ = ZoneInfo(os.getenv("ABSEN_WA_TIMEZONE", "Asia/Jakarta").strip() or "Asia/Jakarta")
ABSEN_WA_RATE_PER_MIN = int(os.getenv("ABSEN_WA_RATE_PER_MIN", "600") or 600)
EXTENSION_ZIP = APP_DIR / "static" / "extension" / "monitoring-center-absen-wa.zip"
_WA_MENUS = ("salaryModule", "jntModule")
_wa_rate: dict[str, list[float]] = {}


def _wa_http(exc: Exception) -> HTTPException:
    return HTTPException(status_code=getattr(exc, "status", 400), detail=str(exc))


def _wa_key(conn: dbapi.Connection, request: Request) -> dbapi.Row:
    row = _wastore.verify_key(conn, request.headers.get("x-extension-key"))
    if row is None:
        raise HTTPException(status_code=401, detail="Kunci extension tidak valid atau sudah dicabut. Buat kunci baru di dashboard.")
    now = _time.monotonic()
    hits = [t for t in _wa_rate.get(row["id"], []) if now - t < 60]
    if len(hits) >= ABSEN_WA_RATE_PER_MIN:
        raise HTTPException(status_code=429, detail="Terlalu banyak kiriman; dicoba lagi otomatis.")
    hits.append(now)
    _wa_rate[row["id"]] = hits
    return row


# ---------------------------------------------------------------------------- dashboard
def _wa_sites(actor: dict[str, Any]) -> list[str] | None:
    return actor_sites(actor)


def _wa_ocr_batch(ids: list[str], progress: Any = None) -> dict[str, int]:
    st = _aocr.status(ABSEN_OCR_LANG)
    if not st["installed"]:
        raise HTTPException(status_code=503, detail=st["message"])
    from app.core import ocr as core_ocr

    out: dict[str, int] = {}
    for mid in ids:
        if progress:
            progress.check_cancel()
        with _ABSEN_OCR_SLOTS:
            with db() as conn:
                s = _wastore.ocr_one(conn, DATA_DIR, mid, lambda png, psm: core_ocr.read_text(png), trust_single=True)
        out[s] = out.get(s, 0) + 1
        if progress:
            progress.tick()
    return out


# ---------------------------------------------------------------------------- tugas berkala
def _absen_wa_ocr_tick() -> None:
    """Tiap menit: baca stempel waktu sampai 15 foto baru (bila PaddleOCR terpasang)."""
    if not _aocr.ocr_available():
        return
    with db() as conn:
        ids = _wastore.ocr_pending_ids(conn, 15)
    if ids:
        _wa_ocr_batch(ids)


def _absen_wa_cleanup_tick() -> None:
    if ABSEN_WA_RETENTION_DAYS <= 0:
        return
    with db() as conn:
        last = _meta_get(conn, "last_absen_wa_cleanup", "") or ""
    if last and (datetime.now(timezone.utc) - datetime.fromisoformat(last)).total_seconds() < 24 * 3600:
        return
    with db() as conn:
        n = _wastore.purge_older_than(conn, DATA_DIR, ABSEN_WA_RETENTION_DAYS)
        from app.domains.absen_wa import rekap as _rekap

        n += _rekap.purge_older_than(conn, ABSEN_WA_RETENTION_DAYS)
        if n:
            write_audit(conn, {"username": "sistem", "role": "system"}, "absen_wa_purged", {"messages": n, "days": ABSEN_WA_RETENTION_DAYS})
        _meta_set(conn, "last_absen_wa_cleanup", utc_now())


V59_PERIODIC.append(_absen_wa_ocr_tick)
V59_PERIODIC.append(_absen_wa_cleanup_tick)


# ---------------------------------------------------------------------------- alamat server & kode sambung
CONNECT_PREFIX = "MCWA1."


def server_url(request: Any) -> str:
    """Alamat server yang diisi di extension: PUBLIC_BASE_URL (produksi, mis. https://absen.perusahaan.id)
    atau alamat yang dipakai browser saat membuka dashboard (X-Forwarded-* hanya dipercaya bila TRUST_PROXY=true)."""
    from app.domains.auth.service import PUBLIC_BASE_URL, TRUST_PROXY

    if PUBLIC_BASE_URL:
        return PUBLIC_BASE_URL
    try:
        headers = request.headers
        if TRUST_PROXY and headers.get("x-forwarded-host"):
            proto = (headers.get("x-forwarded-proto") or "https").split(",")[0].strip()
            host = headers.get("x-forwarded-host").split(",")[0].strip()
            return f"{proto}://{host}"
        return str(request.base_url).rstrip("/")
    except Exception:
        return ""


def connect_code(server: str, key: str) -> str:
    """Satu teks berisi alamat server + kunci, ditempel sekali di extension (popup → "Tempel kode sambung")."""
    import base64
    import json as _json

    raw = _json.dumps({"u": server, "k": key}, separators=(",", ":")).encode("utf-8")
    return CONNECT_PREFIX + base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")
