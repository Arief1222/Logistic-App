"""Email SMTP (opsional) dan notifikasi di dalam aplikasi."""
from __future__ import annotations

import logging
import re
from typing import Any

from fastapi import HTTPException

from app.core import dbcompat as dbapi
from app.core.database import utc_now
from app.domains.auth.service import (
    _RANK,
    SMTP_FROM,
    SMTP_HOST,
    SMTP_PASSWORD,
    SMTP_PORT,
    SMTP_TLS,
    SMTP_USER,
    _json_dict,
    load_role_access,
    role_permissions,
)


# ---------- V54: email (opsional) ----------
def smtp_enabled() -> bool:
    return bool(SMTP_HOST and SMTP_FROM)


def send_email(to: str, subject: str, body: str) -> bool:
    """Kirim email lewat SMTP bila dikonfigurasi. Gagal kirim tidak membatalkan proses."""
    if not smtp_enabled() or not to:
        return False
    import smtplib
    from email.message import EmailMessage
    msg = EmailMessage()
    msg["From"], msg["To"], msg["Subject"] = SMTP_FROM, to, subject
    msg.set_content(body)
    try:
        if SMTP_TLS == "ssl":
            server = smtplib.SMTP_SSL(SMTP_HOST, SMTP_PORT, timeout=15)
        else:
            server = smtplib.SMTP(SMTP_HOST, SMTP_PORT, timeout=15)
            if SMTP_TLS == "starttls":
                server.starttls()
        with server:
            if SMTP_USER:
                server.login(SMTP_USER, SMTP_PASSWORD)
            server.send_message(msg)
        return True
    except Exception:
        logging.getLogger("shelter").exception("Gagal mengirim email ke %s", to)
        return False


def _valid_email(value: Any) -> str:
    email = str(value or "").strip()
    if email and (len(email) > 120 or not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email)):
        raise HTTPException(status_code=400, detail="Format email tidak valid.")
    return email


# ---------- V54: notifikasi di dalam aplikasi ----------
def notify_users(conn: dbapi.Connection, user_ids: Any, title: str, body: str = "", link: str = "", kind: str = "",
                 email: bool = False) -> None:
    now = utc_now()
    for uid in dict.fromkeys(u for u in user_ids if u):
        conn.execute("INSERT INTO notifications(user_id,kind,title,body,link,created_at) VALUES(?,?,?,?,?,?)",
                     (uid, kind, title[:200], body[:1000], link[:200], now))
        if email:
            row = conn.execute("SELECT email FROM users WHERE id=? AND is_active=1", (uid,)).fetchone()
            if row and row["email"]:
                send_email(row["email"], f"[Dokumentasi Shelter] {title}", body)


def users_with_access(conn: dbapi.Connection, menus: Any, need: str = "edit", exclude: str = "") -> list[str]:
    matrix = load_role_access(conn)
    out = []
    for u in conn.execute("SELECT id, role, is_owner, access_override, site_scope FROM users WHERE is_active=1 AND is_hidden=0").fetchall():
        if u["id"] == exclude:
            continue
        actor = {"kind": "user", "role": u["role"], "is_owner": bool(u["is_owner"]), "override": _json_dict(u["access_override"])}
        access = role_permissions(u["role"], bool(u["is_owner"]), matrix, actor["override"])["access"]
        mt = (menus,) if isinstance(menus, str) else tuple(menus)
        if all(_RANK.get(access.get(m, "none"), 0) >= _RANK[need] for m in mt):
            out.append(u["id"])
    return out
