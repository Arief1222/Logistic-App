"""Endpoint HTTP domain jobs. Logika ada di modul service domain ini."""
from __future__ import annotations

import re

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse

from app.core.files import safe_filename
from app.domains.auth.service import ANY_USER_ENDPOINTS, auth, principal_of
from app.domains.jobs.service import JOBS

router = APIRouter()

@router.get("/api/v1/jobs", dependencies=[Depends(auth)])
def list_my_jobs(request: Request = None, all: bool = False):
    """Job milik akun ini (bawaan: yang masih berjalan) — dipakai UI untuk melanjutkan progres setelah refresh."""
    return {"items": JOBS.list_for(principal_of(request), active_only=not all)}


@router.get("/api/v1/jobs/{job_id}", dependencies=[Depends(auth)])
def get_job(job_id: str, request: Request = None):
    if not re.fullmatch(r"[0-9a-f]{32}", job_id or ""):
        raise HTTPException(status_code=404, detail="Proses tidak ditemukan.")
    st = JOBS.get(job_id, principal_of(request))
    if st is None:  # tidak ada, atau milik akun lain: jawaban sama agar tidak bocor
        raise HTTPException(status_code=404, detail="Proses tidak ditemukan atau sudah dibersihkan.")
    return st


@router.get("/api/v1/jobs/{job_id}/file", dependencies=[Depends(auth)])
def download_job_file(job_id: str, request: Request = None):
    if not re.fullmatch(r"[0-9a-f]{32}", job_id or ""):
        raise HTTPException(status_code=404, detail="File tidak ditemukan.")
    found = JOBS.file(job_id, principal_of(request))
    if not found:
        raise HTTPException(status_code=404, detail="File hasil proses tidak ditemukan atau sudah dibersihkan.")
    path, name = found
    media = ("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" if name.lower().endswith(".xlsx")
             else "application/octet-stream")
    return StreamingResponse(open(path, "rb"), media_type=media,
                             headers={"Content-Disposition": f'attachment; filename="{safe_filename(name)}"', "Cache-Control": "no-store"})


@router.post("/api/v1/jobs/{job_id}/cancel", dependencies=[Depends(auth)])
def cancel_job(job_id: str, request: Request = None):
    if not JOBS.request_cancel(job_id, principal_of(request)):
        raise HTTPException(status_code=404, detail="Proses tidak ditemukan atau sudah selesai.")
    return {"ok": True}


# Hak akses: setiap akun boleh memanggil; pemeriksaan pemilik job ada di JOBS.get/file (Pemilik boleh semua).
ANY_USER_ENDPOINTS.update({"list_my_jobs", "get_job", "download_job_file", "cancel_job"})
