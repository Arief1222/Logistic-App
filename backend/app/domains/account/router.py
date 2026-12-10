"""Endpoint HTTP domain account. Logika ada di modul service domain ini."""
from __future__ import annotations

import base64
import json
import re
import secrets
import urllib.error
import urllib.parse
import urllib.request
from datetime import timedelta
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request

from app.core.database import db, utc_now
from app.domains.account.service import _session_item
from app.domains.auth.credentials import (
    _ip_login_blocked,
    activation_url,
    create_password_token,
    new_recovery_codes,
    totp_verify,
    use_recovery_code,
)
from app.domains.auth.service import (
    SESSION_IDLE_MINUTES,
    _now,
    _token_hash,
    auth,
    client_ip,
    hash_password,
    password_problem,
    principal_of,
    public_user,
    request_ua,
    verify_password,
    write_audit,
)
from app.domains.notifications.service import _valid_email, notify_users, send_email, smtp_enabled
from app.domains.users.service import _clean_display_name

router = APIRouter()

# ---------- V54: Profil & Akun ----------
@router.patch("/api/v1/auth/me", dependencies=[Depends(auth)])
def update_my_profile(payload: dict[str, Any], request: Request = None):
    """Pengguna mengubah nama tampilan dan email pemulihannya sendiri."""
    principal = principal_of(request) or {}
    if not payload or set(payload) - {"display_name", "email"}:
        raise HTTPException(status_code=400, detail="Hanya nama tampilan dan email yang dapat diubah sendiri.")
    with db() as conn:
        row = conn.execute("SELECT * FROM users WHERE id=?", (principal.get("id", ""),)).fetchone()
        if not row:
            raise HTTPException(status_code=401, detail="Sesi tidak valid.")
        name = _clean_display_name(payload.get("display_name", row["display_name"]))
        email = _valid_email(payload.get("email", row["email"]))
        changes = {k: [row[k], v] for k, v in {"display_name": name, "email": email}.items() if row[k] != v}
        if changes:
            conn.execute("UPDATE users SET display_name=?, email=?, updated_at=? WHERE id=?", (name, email, utc_now(), row["id"]))
            write_audit(conn, principal, "profile_updated", {"fields": sorted(changes)}, "user", row["id"])
        fresh = conn.execute("SELECT * FROM users WHERE id=?", (row["id"],)).fetchone()
    return {"ok": True, "user": public_user(fresh)}


@router.get("/api/v1/auth/sessions", dependencies=[Depends(auth)])
def list_my_sessions(request: Request = None):
    principal = principal_of(request) or {}
    with db() as conn:
        rows = conn.execute("SELECT * FROM user_sessions WHERE user_id=? AND expires_at>? ORDER BY last_seen_at DESC",
                            (principal.get("id", ""), utc_now())).fetchall()
    return {"items": [_session_item(r, principal.get("token_hash", "")) for r in rows], "idle_minutes": SESSION_IDLE_MINUTES}


@router.delete("/api/v1/auth/sessions/{session_id}", dependencies=[Depends(auth)])
def revoke_my_session(session_id: str, request: Request = None):
    principal = principal_of(request) or {}
    if not re.fullmatch(r"[0-9a-f]{16}", session_id):
        raise HTTPException(status_code=400, detail="ID sesi tidak valid.")
    with db() as conn:
        n = conn.execute("DELETE FROM user_sessions WHERE user_id=? AND substr(token_hash,1,16)=?", (principal.get("id", ""), session_id)).rowcount
        if not n:
            raise HTTPException(status_code=404, detail="Sesi tidak ditemukan.")
        write_audit(conn, principal, "session_revoked", {"session": session_id}, "user", principal.get("id", ""))
    return {"ok": True, "current": principal.get("token_hash", "")[:16] == session_id}


@router.post("/api/v1/auth/sessions/revoke-others", dependencies=[Depends(auth)])
def revoke_other_sessions(request: Request = None):
    principal = principal_of(request) or {}
    with db() as conn:
        n = conn.execute("DELETE FROM user_sessions WHERE user_id=? AND token_hash<>?", (principal.get("id", ""), principal.get("token_hash", ""))).rowcount
        write_audit(conn, principal, "sessions_revoked_others", {"count": n}, "user", principal.get("id", ""))
    return {"ok": True, "revoked": n}


@router.get("/api/v1/auth/my-logins", dependencies=[Depends(auth)])
def list_my_logins(limit: int = 50, request: Request = None):
    """Riwayat login berhasil dan gagal milik akun sendiri."""
    principal = principal_of(request) or {}
    limit = max(1, min(int(limit or 50), 200))
    with db() as conn:
        rows = conn.execute("""SELECT at, action, detail, ip, user_agent FROM audit_log
            WHERE username=? AND action IN ('login','login_failed','logout','session_revoked','sessions_revoked_others','session_expired_idle',
            'password_changed','password_reset_completed','account_activated','totp_enabled','totp_disabled','recovery_used','login_blocked_ip')
            ORDER BY id DESC LIMIT ?""", (principal.get("username", ""), limit)).fetchall()
    return {"items": [dict(r) for r in rows]}


@router.post("/api/v1/auth/2fa/setup", dependencies=[Depends(auth)])
def totp_setup(request: Request = None):
    """Buat kunci rahasia baru (belum aktif sampai dikonfirmasi dengan kode dari aplikasi authenticator)."""
    principal = principal_of(request) or {}
    secret = base64.b32encode(secrets.token_bytes(20)).decode("ascii").rstrip("=")
    with db() as conn:
        row = conn.execute("SELECT * FROM users WHERE id=?", (principal.get("id", ""),)).fetchone()
        if row["totp_enabled"]:
            raise HTTPException(status_code=409, detail="Verifikasi dua langkah sudah aktif. Nonaktifkan dulu untuk membuat kunci baru.")
        conn.execute("UPDATE users SET totp_secret=?, totp_last_step=0 WHERE id=?", (secret, row["id"]))
    issuer = "Dokumentasi Shelter"
    label = urllib.parse.quote(f"{issuer}:{principal.get('username', '')}")
    uri = f"otpauth://totp/{label}?secret={secret}&issuer={urllib.parse.quote(issuer)}&digits=6&period=30"
    return {"secret": secret, "otpauth_uri": uri}


@router.post("/api/v1/auth/2fa/enable", dependencies=[Depends(auth)])
def totp_enable(payload: dict[str, Any], request: Request = None):
    principal = principal_of(request) or {}
    with db() as conn:
        row = conn.execute("SELECT * FROM users WHERE id=?", (principal.get("id", ""),)).fetchone()
        if not row["totp_secret"]:
            raise HTTPException(status_code=400, detail="Buat kunci verifikasi terlebih dahulu.")
        step = totp_verify(row["totp_secret"], str(payload.get("code") or ""), 0)
        if not step:
            raise HTTPException(status_code=400, detail="Kode tidak cocok. Pastikan jam ponsel tepat lalu coba kode terbaru.")
        codes, hashes = new_recovery_codes()
        conn.execute("UPDATE users SET totp_enabled=1, totp_last_step=?, recovery_codes=?, updated_at=? WHERE id=?",
                     (step, json.dumps(hashes), utc_now(), row["id"]))
        write_audit(conn, principal, "totp_enabled", "", "user", row["id"])
    return {"ok": True, "recovery_codes": codes}


@router.post("/api/v1/auth/2fa/disable", dependencies=[Depends(auth)])
def totp_disable(payload: dict[str, Any], request: Request = None):
    principal = principal_of(request) or {}
    with db() as conn:
        row = conn.execute("SELECT * FROM users WHERE id=?", (principal.get("id", ""),)).fetchone()
        if not verify_password(str(payload.get("password") or ""), row["password_hash"]):
            raise HTTPException(status_code=400, detail="Password salah.")
        if row["totp_enabled"]:
            code = str(payload.get("code") or "")
            if not (totp_verify(row["totp_secret"], code, int(row["totp_last_step"] or 0)) or use_recovery_code(conn, row, code)):
                raise HTTPException(status_code=400, detail="Kode verifikasi salah.")
        conn.execute("UPDATE users SET totp_enabled=0, totp_secret='', totp_last_step=0, updated_at=? WHERE id=?", (utc_now(), row["id"]))
        write_audit(conn, principal, "totp_disabled", "", "user", row["id"])
    return {"ok": True}


@router.post("/api/v1/auth/recovery-codes", dependencies=[Depends(auth)])
def regenerate_recovery_codes(payload: dict[str, Any], request: Request = None):
    """Buat 10 kode pemulihan baru (kode lama tidak berlaku). Dipakai untuk login tanpa ponsel atau reset password mandiri."""
    principal = principal_of(request) or {}
    with db() as conn:
        row = conn.execute("SELECT * FROM users WHERE id=?", (principal.get("id", ""),)).fetchone()
        if not verify_password(str(payload.get("password") or ""), row["password_hash"]):
            raise HTTPException(status_code=400, detail="Password salah.")
        codes, hashes = new_recovery_codes()
        conn.execute("UPDATE users SET recovery_codes=?, updated_at=? WHERE id=?", (json.dumps(hashes), utc_now(), row["id"]))
        write_audit(conn, principal, "recovery_codes_generated", "", "user", row["id"])
    return {"ok": True, "recovery_codes": codes}


@router.post("/api/v1/auth/recover")
def auth_recover(payload: dict[str, Any], request: Request = None):
    """Publik: reset password mandiri memakai salah satu kode pemulihan."""
    username = str(payload.get("username") or "").strip().lower()[:60]
    code = str(payload.get("recovery_code") or "")
    new = str(payload.get("new_password") or "")
    ip, ua = client_ip(request), request_ua(request)
    error: HTTPException | None = None
    with db() as conn:
        row = conn.execute("SELECT * FROM users WHERE username=?", (username,)).fetchone()
        who = {**(dict(row) if row else {"username": username}), "ip": ip, "ua": ua}
        if _ip_login_blocked(conn, ip):
            error = HTTPException(status_code=429, detail="Terlalu banyak percobaan gagal dari jaringan ini. Coba lagi nanti.")
        elif not row or not row["is_active"] or not use_recovery_code(conn, row, code):
            write_audit(conn, who, "recovery_failed", "kode pemulihan salah atau akun tidak dapat dipulihkan")
            error = HTTPException(status_code=400, detail="Username atau kode pemulihan salah.")
        else:
            problem = password_problem(new, username)
            if problem:
                # Kode tidak dihabiskan bila password baru ditolak.
                conn.rollback()
                raise HTTPException(status_code=400, detail=problem)
            now = utc_now()
            conn.execute("""UPDATE users SET password_hash=?, must_change_password=0, pending_activation=0, failed_attempts=0, locked_until='',
                password_changed_at=?, updated_at=? WHERE id=?""", (hash_password(new), now, now, row["id"]))
            conn.execute("DELETE FROM user_sessions WHERE user_id=?", (row["id"],))
            write_audit(conn, who, "recovery_used", "password direset memakai kode pemulihan", "user", row["id"])
            notify_users(conn, [row["id"]], "Password Anda direset dengan kode pemulihan", "Bila bukan Anda, segera hubungi admin.", "settings:account", "security", email=True)
    if error:
        raise error
    return {"ok": True, "message": "Password berhasil diganti. Silakan masuk."}


@router.post("/api/v1/auth/forgot")
def auth_forgot(payload: dict[str, Any], request: Request = None):
    """Publik: kirim tautan reset password ke email akun (bila SMTP dikonfigurasi). Respons selalu sama."""
    username = str(payload.get("username") or "").strip().lower()[:60]
    sent = False
    if smtp_enabled() and username:
        with db() as conn:
            row = conn.execute("SELECT * FROM users WHERE username=? AND is_active=1", (username,)).fetchone()
            recent = row and conn.execute("SELECT COUNT(*) FROM password_tokens WHERE user_id=? AND purpose='reset' AND created_at>?",
                                          (row["id"], (_now() - timedelta(minutes=15)).isoformat())).fetchone()[0]
            if row and row["email"] and not recent:
                token = create_password_token(conn, row["id"], "reset", "email", hours=1)
                sent = send_email(row["email"], "[Dokumentasi Shelter] Reset password",
                                  f"Halo {row['display_name']},\n\nBuka tautan berikut dalam 1 jam untuk membuat password baru:\n{activation_url(request, token)}\n\nAbaikan email ini bila Anda tidak meminta reset.")
                write_audit(conn, {**dict(row), "ip": client_ip(request), "ua": request_ua(request)}, "password_reset_email",
                            {"sent": sent}, "user", row["id"])
    return {"ok": True, "smtp_enabled": smtp_enabled(),
            "message": "Jika username terdaftar dan memiliki email, tautan reset sudah dikirim." if smtp_enabled()
            else "Reset lewat email belum diaktifkan. Gunakan kode pemulihan atau hubungi admin."}


@router.get("/api/v1/auth/activation/{token}")
def activation_info(token: str):
    with db() as conn:
        row = conn.execute("""SELECT t.purpose, t.expires_at, t.used_at, u.username, u.display_name FROM password_tokens t
            JOIN users u ON u.id=t.user_id WHERE t.token_hash=?""", (_token_hash(token),)).fetchone()
    if not row or row["used_at"] or row["expires_at"] <= utc_now():
        raise HTTPException(status_code=404, detail="Tautan tidak berlaku atau sudah dipakai. Minta tautan baru ke admin.")
    return {"purpose": row["purpose"], "username": row["username"], "display_name": row["display_name"], "expires_at": row["expires_at"]}


@router.post("/api/v1/auth/activate")
def auth_activate(payload: dict[str, Any], request: Request = None):
    """Publik: pengguna membuat password sendiri lewat tautan aktivasi / reset (sekali pakai)."""
    token = str(payload.get("token") or "")
    new = str(payload.get("new_password") or "")
    with db() as conn:
        t = conn.execute("SELECT * FROM password_tokens WHERE token_hash=?", (_token_hash(token),)).fetchone()
        if not t or t["used_at"] or t["expires_at"] <= utc_now():
            raise HTTPException(status_code=404, detail="Tautan tidak berlaku atau sudah dipakai. Minta tautan baru ke admin.")
        row = conn.execute("SELECT * FROM users WHERE id=?", (t["user_id"],)).fetchone()
        if not row or not row["is_active"]:
            raise HTTPException(status_code=403, detail="Akun ini tidak aktif.")
        problem = password_problem(new, row["username"])
        if problem:
            raise HTTPException(status_code=400, detail=problem)
        now = utc_now()
        conn.execute("""UPDATE users SET password_hash=?, must_change_password=0, pending_activation=0, failed_attempts=0, locked_until='',
            password_changed_at=?, updated_at=? WHERE id=?""", (hash_password(new), now, now, row["id"]))
        conn.execute("UPDATE password_tokens SET used_at=? WHERE token_hash=?", (now, t["token_hash"]))
        conn.execute("DELETE FROM user_sessions WHERE user_id=?", (row["id"],))
        write_audit(conn, {**dict(row), "ip": client_ip(request), "ua": request_ua(request)},
                    "account_activated" if t["purpose"] == "activate" else "password_reset_completed", "", "user", row["id"])
    return {"ok": True, "username": row["username"], "message": "Password tersimpan. Silakan masuk."}
