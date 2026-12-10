"""Endpoint HTTP domain exports. Logika ada di modul service domain ini."""
from __future__ import annotations

from datetime import timedelta
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request

from app.core.database import db
from app.domains.approvals.service import _change_response, submit_change_request
from app.domains.auth.service import _json_dict, _now, auth, deny, has_access, principal_of
from app.domains.exports.service import EXPORT_MAX_ROWS, EXPORT_SCOPE_MENU, EXPORT_TITLES, _export_response
from app.domains.jobs.service import start_file_job

router = APIRouter()

@router.post("/api/v1/export", dependencies=[Depends(auth)])
def export_rows(payload: dict[str, Any], request: Request = None):
    """Ekspor baris terpilih ke Excel (.xlsx) atau PDF. scope=employees|bpjs|pkwt|pkhl, ids=daftar id karyawan.
    full=true (data penting tidak disamarkan) butuh izin 'Data penting: Edit' dan persetujuan dua orang (bila aktif)."""
    scope = str(payload.get("scope") or ""); fmt = str(payload.get("format") or "xlsx").lower()
    if scope not in EXPORT_SCOPE_MENU:
        raise HTTPException(status_code=400, detail="scope harus employees, bpjs, pkwt, atau pkhl.")
    if fmt not in ("xlsx", "pdf"):
        raise HTTPException(status_code=400, detail="Format harus xlsx atau pdf.")
    raw = payload.get("ids")
    if not isinstance(raw, list) or not raw:
        raise HTTPException(status_code=400, detail="Pilih minimal satu baris untuk diekspor.")
    ids = list(dict.fromkeys(str(i) for i in raw if i))
    if len(ids) > EXPORT_MAX_ROWS:
        raise HTTPException(status_code=400, detail=f"Maksimal {EXPORT_MAX_ROWS} baris per ekspor.")
    actor = principal_of(request) or {}
    if not has_access(actor, EXPORT_SCOPE_MENU[scope], "view"):
        raise deny(actor, request, "Akun Anda tidak memiliki akses ke menu ini.")
    full = payload.get("full") is True
    if full:
        if not has_access(actor, "sensitive", "edit"):
            raise deny(actor, request, "Ekspor data penting tanpa disamarkan membutuhkan izin \"Data penting: Edit\".")
        with db() as conn:
            req = submit_change_request(conn, actor, "export_full", scope, f"Ekspor data penuh {EXPORT_TITLES[scope]}",
                                        f"{len(ids)} baris · {fmt.upper()}", {"scope": scope, "ids": ids, "format": fmt})
        if req.get("pending"):
            return _change_response(req)
    if payload.get("as_job") is True:  # 2.0: dibuat di latar belakang, diunduh dari panel Proses
        return start_file_job("export_rows", actor, f"Menyusun {EXPORT_TITLES[scope]} ({len(ids)} baris)",
                              lambda: _export_response(actor, scope, ids, fmt, full))
    return _export_response(actor, scope, ids, fmt, full)


@router.get("/api/v1/export/requests/{request_id}/download", dependencies=[Depends(auth)])
def download_export_request(request_id: str, request: Request = None):
    """Unduh ekspor data penuh yang sudah disetujui. Hanya pengaju, maksimal 3 kali, dalam 24 jam setelah disetujui."""
    actor = principal_of(request) or {}
    with db() as conn:
        r = conn.execute("SELECT * FROM change_requests WHERE id=? AND kind='export_full'", (request_id,)).fetchone()
        if not r or r["requested_by_id"] != actor.get("id"):
            raise HTTPException(status_code=404, detail="Permintaan ekspor tidak ditemukan.")
        if r["status"] != "approved":
            raise HTTPException(status_code=409, detail="Permintaan ekspor belum disetujui." if r["status"] == "pending" else "Permintaan ekspor tidak disetujui.")
        if r["decided_at"] < (_now() - timedelta(hours=24)).isoformat() or r["downloads"] >= 3:
            raise HTTPException(status_code=410, detail="Tautan unduhan sudah tidak berlaku (lebih dari 24 jam atau sudah 3 kali diunduh). Ajukan ekspor baru.")
        conn.execute("UPDATE change_requests SET downloads=downloads+1 WHERE id=?", (request_id,))
        payload = _json_dict(r["payload_json"])
    if not has_access(actor, "sensitive", "edit"):
        raise deny(actor, request, "Izin \"Data penting: Edit\" Anda sudah dicabut.")
    return _export_response(actor, payload["scope"], payload["ids"], payload.get("format", "xlsx"), True, request_id)
