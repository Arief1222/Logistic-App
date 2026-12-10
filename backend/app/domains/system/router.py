"""Endpoint HTTP domain system. Logika ada di modul service domain ini."""
from __future__ import annotations

import base64
import json
import urllib.error
import urllib.parse
import urllib.request
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request

from app.core import migrations as _migrations
from app.core.config import CLAUDE_API_KEY, CLAUDE_API_VERSION, CLAUDE_MODEL, ENABLE_API_DOCS, GOOGLE_DRIVE_ENABLED
from app.core.database import db, utc_now
from app.domains.auth.service import OWNER_ONLY_ENDPOINTS, auth, principal_of, write_audit

router = APIRouter()

@router.get("/")
def root():
    return {
        "service": "Dokumentasi Shelter API",
        "version": "1.0.0",
        "status": "running",
        "docs": "/docs" if ENABLE_API_DOCS else None,
        "google_drive_enabled": GOOGLE_DRIVE_ENABLED,
        "auth_enabled": True,
        "login": "/api/v1/auth/login",
    }


@router.get("/health")
def health():
    return {"ok": True, "time": utc_now()}

# V35: jenis lampiran ditentukan dari isi file (magic bytes), bukan dari Content-Type kiriman klien.


@router.get("/api/v1/shelter/ai/claude/status", dependencies=[Depends(auth)])
def claude_ai_status():
    """Return Claude configuration without ever exposing the API secret."""
    return {
        "ok": True,
        "provider": "Anthropic Claude API",
        "configured": bool(CLAUDE_API_KEY),
        "model": CLAUDE_MODEL,
        "api_key_visible": False,
    }


@router.post("/api/v1/shelter/ai/claude/complete", dependencies=[Depends(auth)])
async def claude_ai_complete(payload: dict[str, Any], request: Request = None):
    """Send text and optional images to Claude Messages API; API key stays server-side."""
    if not CLAUDE_API_KEY:
        raise HTTPException(status_code=503, detail="Claude API belum dikonfigurasi. Tambahkan CLAUDE_API_KEY pada .env backend lalu restart server.")
    prompt = str(payload.get("prompt") or "").strip()
    if not prompt or len(prompt) > 60000:
        raise HTTPException(status_code=400, detail="Prompt kosong atau melebihi 60.000 karakter.")
    images = payload.get("images") or []
    if not isinstance(images, list) or len(images) > 8:
        raise HTTPException(status_code=400, detail="Maksimal 8 gambar per permintaan.")
    content: list[dict[str, Any]] = [{"type": "text", "text": prompt}]
    total_bytes = 0
    allowed_mime = {"image/jpeg", "image/png", "image/gif", "image/webp"}
    for item in images:
        if not isinstance(item, dict):
            raise HTTPException(status_code=400, detail="Format gambar tidak valid.")
        mime = str(item.get("media_type") or "image/jpeg").lower().strip()
        encoded = str(item.get("data") or "").strip()
        if mime not in allowed_mime or not encoded:
            raise HTTPException(status_code=415, detail="Format gambar Claude harus JPEG, PNG, GIF, atau WebP.")
        try:
            raw = base64.b64decode(encoded, validate=True)
        except Exception:
            raise HTTPException(status_code=400, detail="Data base64 gambar tidak valid.")
        total_bytes += len(raw)
        if len(raw) > 10 * 1024 * 1024 or total_bytes > 20 * 1024 * 1024:
            raise HTTPException(status_code=413, detail="Ukuran gambar terlalu besar (maksimal 10 MB per gambar dan 20 MB total).")
        content.append({"type": "image", "source": {"type": "base64", "media_type": mime, "data": encoded}})

    request_body = {
        "model": CLAUDE_MODEL,
        "max_tokens": 12000,
        "temperature": 0,
        "system": "Ikuti instruksi pengguna dengan teliti. Jika diminta JSON, keluarkan hanya JSON valid tanpa markdown atau teks pembuka. Jangan mengarang data yang tidak terlihat.",
        "messages": [{"role": "user", "content": content}],
    }
    req = urllib.request.Request(
        "https://api.anthropic.com/v1/messages",
        data=json.dumps(request_body).encode("utf-8"),
        headers={
            "x-api-key": CLAUDE_API_KEY,
            "anthropic-version": CLAUDE_API_VERSION,
            "content-type": "application/json",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=150) as response:
            result = json.loads(response.read().decode("utf-8"))
        text_parts = [block.get("text", "") for block in result.get("content", []) if block.get("type") == "text"]
        output = "\n".join(part for part in text_parts if part).strip()
        if not output:
            raise ValueError("Claude tidak mengembalikan teks.")
        with db() as conn:
            write_audit(conn, principal_of(request), "ai_completion", {"images": len(images), "prompt_chars": len(prompt),
                        "usage": result.get("usage", {})})
        return {
            "ok": True,
            "text": output,
            "model": result.get("model", CLAUDE_MODEL),
            "usage": result.get("usage", {}),
        }
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", "replace")[:1000]
        try:
            err = json.loads(detail).get("error", {}).get("message") or detail
        except Exception:
            err = detail
        raise HTTPException(status_code=502, detail=f"Claude API gagal ({exc.code}): {err}")
    except urllib.error.URLError as exc:
        raise HTTPException(status_code=502, detail=f"Tidak dapat menghubungi Claude API: {exc.reason}")
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Respons Claude tidak dapat diproses: {exc}")


@router.get("/api/v1/admin/migrations", dependencies=[Depends(auth)])
def list_migrations():
    """Daftar migrasi database yang sudah dijalankan (khusus akun kunci)."""
    return {"items": _migrations.applied_list(db), "latest": max((m[0] for m in _migrations.MIGRATIONS), default=0)}


OWNER_ONLY_ENDPOINTS.add("list_migrations")
