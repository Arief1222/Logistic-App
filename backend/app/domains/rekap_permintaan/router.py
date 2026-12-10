"""Endpoint HTTP domain rekap_permintaan (tab "Rekap Permintaan").

* ``POST /api/v1/absen-wa/rekap-permintaan`` — dari extension (kunci extension Absen WA, header ``X-Extension-Key``).
* ``GET  /api/v1/rekap-permintaan``            — dashboard: permintaan chat + ringkasan + kuota gambar untuk rentang tanggal.
* ``POST /api/v1/rekap-permintaan/hide``       — abaikan / tampilkan lagi data yang salah baca.
"""
from __future__ import annotations

import json
import os
from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request
from starlette.concurrency import run_in_threadpool

from app.core.database import db, utc_now
from app.domains.absen_wa.service import _WA_MENUS, ABSEN_WA_RETENTION_DAYS, ABSEN_WA_TZ, _wa_key, _wa_sites
from app.domains.auth.service import ENDPOINT_ACCESS, auth, principal_of, write_audit
from app.domains.backup.service import _meta_get, _meta_set
from app.domains.jobs.service import V59_PERIODIC
from app.domains.rekap_permintaan import store as _rk

router = APIRouter()
MAX_BODY_BYTES = int(os.getenv("REKAP_MAX_BODY_BYTES", str(4 * 1024 * 1024)) or 4 * 1024 * 1024)


def _http(exc: Exception) -> HTTPException:
    return HTTPException(status_code=getattr(exc, "status", 400), detail=str(exc))


@router.post("/api/v1/absen-wa/rekap-permintaan")
async def rekap_permintaan_ingest(request: Request):
    raw = await request.body()
    if len(raw) > MAX_BODY_BYTES:
        raise HTTPException(status_code=413, detail="Kiriman rekap terlalu besar.")
    try:
        body = json.loads(raw or b"{}")
    except ValueError:
        raise HTTPException(status_code=400, detail="Isi kiriman bukan JSON.")
    try:
        items, kuota = _rk.parse_payload(body)
    except _rk.RekapError as exc:
        raise _http(exc)

    def work() -> dict[str, Any]:
        with db() as conn:
            key = _wa_key(conn, request)
            return _rk.ingest(conn, key, items, kuota)
    res = await run_in_threadpool(work)
    return {"ok": True, **res}


@router.get("/api/v1/rekap-permintaan", dependencies=[Depends(auth)])
def rekap_permintaan_list(date_from: str = "", date_to: str = "", chat: str = "", project: str = "", q: str = "",
                          include_hidden: bool = False, request: Request = None):
    actor = principal_of(request) or {}
    if not date_from:
        date_from = datetime.now(ABSEN_WA_TZ).strftime("%Y-%m-%d")
    with db() as conn:
        try:
            return _rk.query(conn, _wa_sites(actor), date_from, date_to, chat[:160], project[:120], q[:80], include_hidden)
        except _rk.RekapError as exc:
            raise _http(exc)


@router.post("/api/v1/rekap-permintaan/hide", dependencies=[Depends(auth)])
def rekap_permintaan_hide(payload: dict[str, Any], request: Request = None):
    actor = principal_of(request) or {}
    kind = str(payload.get("kind") or "")
    ids = [str(i) for i in (payload.get("ids") or [])][:500]
    hidden = bool(payload.get("hidden", True))
    with db() as conn:
        try:
            n = _rk.set_hidden(conn, kind, ids, hidden, _wa_sites(actor))
        except _rk.RekapError as exc:
            raise _http(exc)
        write_audit(conn, actor, "rekap_permintaan_hide", {"kind": kind, "rows": n, "hidden": hidden})
    return {"ok": True, "updated": n}


def _rekap_cleanup_tick() -> None:
    """Sekali sehari: hapus rekap yang lebih lama dari retensi Absen WA (ABSEN_WA_RETENTION_DAYS)."""
    if ABSEN_WA_RETENTION_DAYS <= 0:
        return
    with db() as conn:
        last = _meta_get(conn, "last_rekap_permintaan_cleanup", "") or ""
    if last and (datetime.now(timezone.utc) - datetime.fromisoformat(last)).total_seconds() < 24 * 3600:
        return
    with db() as conn:
        n = _rk.purge_older_than(conn, ABSEN_WA_RETENTION_DAYS)
        if n:
            write_audit(conn, {"username": "sistem", "role": "system"}, "rekap_permintaan_purged", {"rows": n, "days": ABSEN_WA_RETENTION_DAYS})
        _meta_set(conn, "last_rekap_permintaan_cleanup", utc_now())


V59_PERIODIC.append(_rekap_cleanup_tick)

ENDPOINT_ACCESS.update({
    "rekap_permintaan_list": (_WA_MENUS, "view"),
    "rekap_permintaan_hide": (_WA_MENUS, "edit"),
})
