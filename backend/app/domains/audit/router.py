"""Endpoint HTTP domain audit. Logika ada di modul service domain ini."""
from __future__ import annotations

import math
import re
from datetime import datetime
from io import BytesIO
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import FileResponse, Response

from app.core.database import db
from app.domains.audit.service import _audit_item, _audit_where, archive_old_audit
from app.domains.auth.service import (
    AUDIT_ARCHIVE_DIR,
    AUDIT_RETENTION_DAYS,
    ROLE_LABELS,
    _audit_hash,
    _wib_tz,
    auth,
    principal_of,
    refresh_roles,
    write_audit,
)
from app.domains.jobs.service import start_file_job

router = APIRouter()

@router.get("/api/v1/auth/audit", dependencies=[Depends(auth)])
def list_audit_log(limit: int = 100, page: int = 1, username: str | None = None, action: str | None = None, q: str | None = None,
                   date_from: str | None = None, date_to: str | None = None, entity_type: str | None = None, entity_id: str | None = None):
    limit = max(1, min(int(limit or 100), 500))
    page = max(1, int(page or 1))
    where, params = _audit_where(username, action, q, date_from, date_to, entity_type, entity_id)
    with db() as conn:
        refresh_roles(conn)
        total = conn.execute(f"SELECT COUNT(*) FROM audit_log{where}", params).fetchone()[0]
        rows = conn.execute(f"SELECT * FROM audit_log{where} ORDER BY id DESC LIMIT ? OFFSET ?", (*params, limit, (page - 1) * limit)).fetchall()
        actions = [r[0] for r in conn.execute("SELECT DISTINCT action FROM audit_log ORDER BY action").fetchall()]
        oldest = conn.execute("SELECT MIN(at) FROM audit_log").fetchone()[0]
    return {"items": [_audit_item(r) for r in rows], "total": total, "page": page, "limit": limit,
            "pages": max(1, math.ceil(total / limit)), "actions": actions, "oldest": oldest, "retention_days": AUDIT_RETENTION_DAYS}


@router.get("/api/v1/auth/audit/export", dependencies=[Depends(auth)])
def export_audit_log(format: str = "xlsx", username: str | None = None, action: str | None = None, q: str | None = None,
                     date_from: str | None = None, date_to: str | None = None, entity_type: str | None = None, entity_id: str | None = None,
                     as_job: bool = False, request: Request = None):
    if as_job:  # 2.0: berkas disusun di latar belakang (panel Proses)
        actor = principal_of(request)
        return start_file_job("audit_export", actor, "Menyusun Log Aktivitas", lambda: _build_audit_export(
            format, username, action, q, date_from, date_to, entity_type, entity_id, actor))
    return _build_audit_export(format, username, action, q, date_from, date_to, entity_type, entity_id, principal_of(request))


def _build_audit_export(format: str, username: str | None, action: str | None, q: str | None, date_from: str | None,
                        date_to: str | None, entity_type: str | None, entity_id: str | None, actor: Any) -> Response:
    fmt = (format or "xlsx").lower()
    if fmt not in ("xlsx", "csv"):
        raise HTTPException(status_code=400, detail="Format harus xlsx atau csv.")
    where, params = _audit_where(username, action, q, date_from, date_to, entity_type, entity_id)
    with db() as conn:
        rows = conn.execute(f"SELECT * FROM audit_log{where} ORDER BY id DESC LIMIT 50001", params).fetchall()
        if len(rows) > 50000:
            raise HTTPException(status_code=400, detail="Lebih dari 50.000 baris. Persempit rentang tanggal atau filter.")
        write_audit(conn, actor, "audit_exported",
                    {"format": fmt, "rows": len(rows), "filter": {k: v for k, v in {"username": username, "action": action, "q": q,
                     "date_from": date_from, "date_to": date_to}.items() if v}})
    head = ["ID", "Waktu (WIB)", "Pengguna", "Peran", "Aktivitas", "Detail", "IP", "Perangkat", "Jenis data", "ID data", "Hash"]
    tz = _wib_tz()
    def when(v):
        try: return datetime.fromisoformat(v).astimezone(tz).strftime("%Y-%m-%d %H:%M:%S")
        except (TypeError, ValueError): return v or ""
    data = [[r["id"], when(r["at"]), r["username"], ROLE_LABELS.get(r["role"], r["role"]), r["action"], r["detail"], r["ip"],
             r["user_agent"], r["entity_type"], r["entity_id"], r["row_hash"]] for r in rows]
    stamp = datetime.now(tz).strftime("%Y%m%d-%H%M")
    if fmt == "csv":
        import csv
        import io
        buf = io.StringIO(); w = csv.writer(buf); w.writerow(head); w.writerows(data)
        return Response(content=("﻿" + buf.getvalue()).encode("utf-8"), media_type="text/csv; charset=utf-8",
                        headers={"Content-Disposition": f'attachment; filename="Log-Aktivitas-{stamp}.csv"', "Cache-Control": "no-store"})
    from openpyxl import Workbook
    from openpyxl.styles import Font, PatternFill
    wb = Workbook(); ws = wb.active; ws.title = "Log Aktivitas"
    ws.append(head)
    for c in ws[1]:
        c.font = Font(bold=True, color="FFFFFF"); c.fill = PatternFill("solid", fgColor="1F4E79")
    for row in data:
        ws.append([str(v) if v is not None else "" for v in row])
    for col, width in zip("ABCDEFGHIJK", (8, 20, 16, 16, 24, 60, 16, 30, 14, 20, 20)):
        ws.column_dimensions[col].width = width
    ws.freeze_panes = "A2"; ws.auto_filter.ref = f"A1:K{len(data) + 1}"
    buf = BytesIO(); wb.save(buf)
    return Response(content=buf.getvalue(), media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={"Content-Disposition": f'attachment; filename="Log-Aktivitas-{stamp}.xlsx"', "Cache-Control": "no-store"})


@router.get("/api/v1/auth/audit/verify", dependencies=[Depends(auth)])
def verify_audit_log():
    """Periksa rantai hash log aktivitas: baris yang diubah/dihapus langsung di database akan terdeteksi."""
    with db() as conn:
        anchor = conn.execute("SELECT value FROM app_meta WHERE key='audit_chain_anchor'").fetchone()
        prev = anchor["value"] if anchor else None
        checked = 0; broken: list[dict[str, Any]] = []
        for r in conn.execute("SELECT * FROM audit_log ORDER BY id"):
            if prev is not None and r["prev_hash"] != prev:
                broken.append({"id": r["id"], "reason": "rantai terputus (ada baris yang dihapus/disisipkan sebelum baris ini)"})
            if _audit_hash(r["prev_hash"], dict(r)) != r["row_hash"]:
                broken.append({"id": r["id"], "reason": "isi baris tidak cocok dengan hash (diubah)"})
            prev = r["row_hash"]; checked += 1
            if len(broken) >= 50:
                break
    return {"ok": not broken, "checked": checked, "problems": broken}


@router.post("/api/v1/auth/audit/archive", dependencies=[Depends(auth)])
def archive_audit_log(payload: dict[str, Any] | None = None, request: Request = None):
    days = (payload or {}).get("days", AUDIT_RETENTION_DAYS)
    if not isinstance(days, int) or days < 30:
        raise HTTPException(status_code=400, detail="Masa simpan minimal 30 hari.")
    with db() as conn:
        return archive_old_audit(conn, days, principal_of(request))


@router.get("/api/v1/auth/audit/archives", dependencies=[Depends(auth)])
def list_audit_archives():
    files = sorted(AUDIT_ARCHIVE_DIR.glob("audit-*.jsonl.gz"), reverse=True) if AUDIT_ARCHIVE_DIR.exists() else []
    return {"items": [{"name": f.name, "size": f.stat().st_size} for f in files], "retention_days": AUDIT_RETENTION_DAYS}


@router.get("/api/v1/auth/audit/archives/{name}", dependencies=[Depends(auth)])
def download_audit_archive(name: str, request: Request = None):
    if not re.fullmatch(r"audit-\d+-\d+-\d{14}\.jsonl\.gz", name):
        raise HTTPException(status_code=400, detail="Nama arsip tidak valid.")
    path = AUDIT_ARCHIVE_DIR / name
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Arsip tidak ditemukan.")
    with db() as conn:
        write_audit(conn, principal_of(request), "audit_archive_downloaded", {"file": name})
    return FileResponse(path, media_type="application/gzip", filename=name)
