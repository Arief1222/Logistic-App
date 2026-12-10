"""Token aktivasi/reset password, verifikasi dua langkah (TOTP) dan kode pemulihan, pembatasan login per IP."""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import re
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any

from app.core import dbcompat as dbapi
from app.domains.auth.service import (
    ACTIVATION_HOURS,
    LOGIN_IP_MAX_FAILURES,
    LOGIN_IP_WINDOW_MINUTES,
    PUBLIC_BASE_URL,
    _json_list,
    _now,
    _token_hash,
    hash_password,
)


# ---------- V54: token aktivasi / reset password ----------
def create_password_token(conn: dbapi.Connection, user_id: str, purpose: str, created_by: str = "", hours: int | None = None) -> str:
    token = secrets.token_urlsafe(32)
    now = _now()
    conn.execute("UPDATE password_tokens SET used_at=? WHERE user_id=? AND used_at=''", (now.isoformat(), user_id))
    conn.execute("INSERT INTO password_tokens(token_hash,user_id,purpose,created_at,expires_at,created_by) VALUES(?,?,?,?,?,?)",
                 (_token_hash(token), user_id, purpose, now.isoformat(), (now + timedelta(hours=hours or ACTIVATION_HOURS)).isoformat(), created_by))
    return token


def activation_url(request: Any, token: str) -> str:
    base = PUBLIC_BASE_URL
    if not base:
        try:
            base = str(request.base_url).rstrip("/")
        except Exception:
            base = ""
    return f"{base}/#activate={token}"


# ---------- V54: verifikasi dua langkah (TOTP, RFC 6238) & kode pemulihan ----------
def _totp_code(secret_b32: str, step: int) -> str:
    key = base64.b32decode(secret_b32 + "=" * (-len(secret_b32) % 8), casefold=True)
    digest = hmac.new(key, step.to_bytes(8, "big"), hashlib.sha1).digest()
    offset = digest[-1] & 0x0F
    value = int.from_bytes(digest[offset:offset + 4], "big") & 0x7FFFFFFF
    return f"{value % 1_000_000:06d}"


def totp_verify(secret_b32: str, code: str, last_step: int = 0, at: float | None = None) -> int:
    """Kembalikan nomor langkah yang cocok (>0) atau 0. Kode yang sudah dipakai (step <= last_step) ditolak."""
    code = re.sub(r"\s+", "", str(code or ""))
    if not re.fullmatch(r"\d{6}", code) or not secret_b32:
        return 0
    now_step = int((at if at is not None else datetime.now(timezone.utc).timestamp()) // 30)
    for step in (now_step - 1, now_step, now_step + 1):
        if step > last_step and hmac.compare_digest(_totp_code(secret_b32, step), code):
            return step
    return 0


def new_recovery_codes(n: int = 10) -> tuple[list[str], list[str]]:
    codes = [f"{secrets.token_hex(2)}-{secrets.token_hex(2)}-{secrets.token_hex(2)}" for _ in range(n)]
    return codes, [_token_hash(c.replace("-", "").lower()) for c in codes]


def use_recovery_code(conn: dbapi.Connection, user_row: Any, code: str) -> bool:
    norm = re.sub(r"[\s-]+", "", str(code or "")).lower()
    if not re.fullmatch(r"[0-9a-f]{12}", norm):
        return False
    hashes = _json_list(user_row["recovery_codes"])
    h = _token_hash(norm)
    if h not in hashes:
        return False
    hashes.remove(h)
    conn.execute("UPDATE users SET recovery_codes=? WHERE id=?", (json.dumps(hashes), user_row["id"]))
    return True


def _ip_login_blocked(conn: dbapi.Connection, ip: str) -> bool:
    if not ip:
        return False
    since = (_now() - timedelta(minutes=LOGIN_IP_WINDOW_MINUTES)).isoformat()
    n = conn.execute("SELECT COUNT(*) FROM audit_log WHERE action IN ('login_failed','recovery_failed') AND ip=? AND at>?", (ip, since)).fetchone()[0]
    return n >= LOGIN_IP_MAX_FAILURES
_DUMMY_HASH = hash_password("dummy-password-0")
