"""Endpoint HTTP domain notifications. Logika ada di modul service domain ini."""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, Request

from app.core.database import db, utc_now
from app.domains.auth.service import auth, principal_of

router = APIRouter()

@router.get("/api/v1/notifications", dependencies=[Depends(auth)])
def list_notifications(unread: bool = False, limit: int = 50, request: Request = None):
    actor = principal_of(request) or {}
    limit = max(1, min(int(limit or 50), 200))
    with db() as conn:
        rows = conn.execute("SELECT * FROM notifications WHERE user_id=?" + (" AND read_at=''" if unread else "") + " ORDER BY id DESC LIMIT ?",
                            (actor.get("id", ""), limit)).fetchall()
        n = conn.execute("SELECT COUNT(*) FROM notifications WHERE user_id=? AND read_at=''", (actor.get("id", ""),)).fetchone()[0]
    return {"items": [dict(r) for r in rows], "unread": n}


@router.post("/api/v1/notifications/read", dependencies=[Depends(auth)])
def mark_notifications_read(payload: dict[str, Any] | None = None, request: Request = None):
    actor = principal_of(request) or {}
    ids = (payload or {}).get("ids")
    with db() as conn:
        if isinstance(ids, list) and ids:
            clean = [int(i) for i in ids[:500] if str(i).isdigit()]
            if clean:
                conn.execute(f"UPDATE notifications SET read_at=? WHERE user_id=? AND id IN ({','.join('?' * len(clean))})", (utc_now(), actor.get("id", ""), *clean))
        else:
            conn.execute("UPDATE notifications SET read_at=? WHERE user_id=? AND read_at=''", (utc_now(), actor.get("id", "")))
    return {"ok": True}
