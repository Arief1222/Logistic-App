"""Endpoint HTTP domain digest. Logika ada di modul service domain ini."""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request
from starlette.concurrency import run_in_threadpool

from app.core.database import db, utc_now
from app.domains.auth.service import auth, principal_of, write_audit
from app.domains.backup.service import DIGEST_HOUR, _meta_get
from app.domains.digest.service import (
    DIGEST_TOPICS,
    _digest_topics,
    _wa_number,
    build_digest,
    run_digest,
    send_digest_for,
    wa_enabled,
)
from app.domains.notifications.service import smtp_enabled

router = APIRouter()

@router.get("/api/v1/auth/digest", dependencies=[Depends(auth)])
def my_digest_settings(request: Request = None):
    actor = principal_of(request) or {}
    with db() as conn:
        row = conn.execute("SELECT * FROM users WHERE id=?", (actor.get("id", ""),)).fetchone()
        last = _meta_get(conn, "last_digest", None)
    if not row:
        raise HTTPException(status_code=401, detail="Sesi tidak valid.")
    return {"digest_email": bool(row["digest_email"]), "digest_wa": bool(row["digest_wa"]), "wa_number": row["wa_number"],
            "email": row["email"], "smtp_enabled": smtp_enabled(), "wa_enabled": wa_enabled(), "hour": DIGEST_HOUR, "last_run": last,
            "topics": sorted(_digest_topics(row)), "topic_labels": DIGEST_TOPICS,
            "preview": build_digest(row)["text"]}


@router.put("/api/v1/auth/digest", dependencies=[Depends(auth)])
def update_my_digest(payload: dict[str, Any], request: Request = None):
    actor = principal_of(request) or {}
    if set(payload) - {"digest_email", "digest_wa", "wa_number", "topics"}:
        raise HTTPException(status_code=400, detail="Field tidak valid.")
    with db() as conn:
        row = conn.execute("SELECT * FROM users WHERE id=?", (actor.get("id", ""),)).fetchone()
        wa = str(payload.get("wa_number", row["wa_number"]) or "").strip()
        if wa and not _wa_number(wa):
            raise HTTPException(status_code=400, detail="Nomor WhatsApp tidak valid. Contoh: 081234567890.")
        de, dw = bool(payload.get("digest_email", row["digest_email"])), bool(payload.get("digest_wa", row["digest_wa"]))
        if de and not row["email"]:
            raise HTTPException(status_code=400, detail="Isi email di profil terlebih dahulu.")
        if dw and not wa:
            raise HTTPException(status_code=400, detail="Isi nomor WhatsApp terlebih dahulu.")
        topics = row["digest_topics"]
        if "topics" in payload:
            if not isinstance(payload["topics"], list) or set(payload["topics"]) - set(DIGEST_TOPICS):
                raise HTTPException(status_code=400, detail="Topik ringkasan tidak valid.")
            topics = ",".join(t for t in DIGEST_TOPICS if t in payload["topics"])
        conn.execute("UPDATE users SET digest_email=?, digest_wa=?, wa_number=?, digest_topics=?, updated_at=? WHERE id=?",
                     (int(de), int(dw), wa, topics, utc_now(), row["id"]))
        write_audit(conn, actor, "digest_settings_updated", {"email": de, "wa": dw}, "user", row["id"])
    return {"ok": True}


@router.post("/api/v1/auth/digest/test", dependencies=[Depends(auth)])
async def test_my_digest(request: Request = None):
    actor = principal_of(request) or {}
    with db() as conn:
        row = conn.execute("SELECT * FROM users WHERE id=?", (actor.get("id", ""),)).fetchone()
    res = await run_in_threadpool(send_digest_for, row, True)
    with db() as conn:
        write_audit(conn, actor, "digest_test_sent", {k: res.get(k) for k in ("email", "wa", "wa_error")})
    return res


@router.post("/api/v1/admin/digest/run", dependencies=[Depends(auth)])
async def run_digest_now(request: Request = None):
    """Kirim ringkasan harian ke semua pengguna yang berlangganan sekarang (akun kunci)."""
    return await run_in_threadpool(run_digest, principal_of(request) or {})
