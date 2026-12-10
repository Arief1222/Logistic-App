"""Utilitas berkas: nama file aman, metadata unggahan, unggah ke Google Drive, normalisasi identitas."""
from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

from fastapi import HTTPException

from app.core.config import GOOGLE_CREDENTIALS, GOOGLE_DRIVE_ENABLED, GOOGLE_DRIVE_FOLDER_ID


def safe_filename(name: str) -> str:
    name = Path(name or "lampiran").name
    name = re.sub(r"[^A-Za-z0-9._-]+", "_", name).strip("._")
    return (name or "lampiran")[:120]

def parse_metadata(raw: bytes) -> dict[str, Any]:
    try:
        value = json.loads(raw.decode("utf-8"))
    except Exception:
        raise HTTPException(status_code=400, detail="Field metadata bukan JSON yang valid.")
    if not isinstance(value, dict):
        raise HTTPException(status_code=400, detail="Metadata harus berupa objek JSON.")
    return value

def upload_to_drive(local_path: Path, filename: str, mime_type: str | None) -> str | None:
    if not GOOGLE_DRIVE_ENABLED:
        return None
    if not GOOGLE_CREDENTIALS or not GOOGLE_DRIVE_FOLDER_ID:
        raise RuntimeError("Google Drive aktif tetapi kredensial atau folder ID belum dikonfigurasi.")
    try:
        from google.oauth2 import service_account
        from googleapiclient.discovery import build
        from googleapiclient.http import MediaFileUpload
        scopes = ["https://www.googleapis.com/auth/drive"]
        creds = service_account.Credentials.from_service_account_file(
            GOOGLE_CREDENTIALS, scopes=scopes
        )
        service = build("drive", "v3", credentials=creds, cache_discovery=False)
        body = {"name": filename, "parents": [GOOGLE_DRIVE_FOLDER_ID]}
        media = MediaFileUpload(str(local_path), mimetype=mime_type or "application/octet-stream", resumable=True)
        result = service.files().create(
            body=body, media_body=media, fields="id"
        ).execute()
        return result.get("id")
    except Exception as exc:
        raise RuntimeError(f"Gagal mengunggah ke Google Drive: {exc}") from exc

def normalize_identity(value: str) -> str:
    return re.sub(r"\s+", " ", value.strip()).casefold()


def caption_identity(metadata: dict[str, Any]) -> tuple[str, str]:
    """Resolve employee/company only from the original WhatsApp photo caption.

    Common caption form: "Qholun, shelter". Structured extension fields are
    accepted only when their values are actually present in the caption text.
    Sender/chat names and image OCR are deliberately never used here.
    """
    caption = str(metadata.get("caption") or "").strip()
    caption_fold = normalize_identity(caption)
    employee = str(metadata.get("employeeName") or "").strip()
    company = str(metadata.get("companyName") or "").strip()
    if employee and normalize_identity(employee) not in caption_fold:
        employee = ""
    if company and normalize_identity(company) not in caption_fold:
        company = ""
    if not employee or not company:
        parts = [re.sub(r"^[\s:：-]+|[\s:：-]+$", "", x).strip() for x in re.split(r"[,，\n|]+", caption, maxsplit=2)]
        parts = [x for x in parts if x]
        if len(parts) < 2:
            # V39: "Nama - Perusahaan" / "Nama / Perusahaan" (pemisah diapit spasi)
            parts = [x.strip() for x in re.split(r"\s+[-–—/]\s+", caption, maxsplit=1) if x.strip()]
        if len(parts) >= 2:
            employee = employee or parts[0]
            # Kata jenis absensi di belakang perusahaan ("shelter masuk") bukan bagian nama perusahaan.
            company = company or (re.sub(r"\b(masuk|datang|berangkat|pulang|keluar|in|out)\b", " ", parts[1], flags=re.I).strip() or parts[1])
            company = re.sub(r"\s+", " ", company)
    return employee[:120], company[:120]
