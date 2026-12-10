"""Endpoint HTTP domain auth. Logika ada di modul service domain ini."""
from __future__ import annotations

import secrets
from datetime import datetime, timedelta
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import JSONResponse

from app.core.database import db, utc_now
from app.domains.approvals.service import _pending_approval_count
from app.domains.auth.credentials import _DUMMY_HASH, _ip_login_blocked, totp_verify, use_recovery_code
from app.domains.auth.service import (
    LOCK_AFTER_FAILURES,
    LOCK_MINUTES,
    LOGIN_IP_MAX_FAILURES,
    LOGIN_IP_WINDOW_MINUTES,
    SESSION_HOURS,
    SESSION_IDLE_MINUTES,
    _json_dict,
    _now,
    _token_hash,
    _wib_clock,
    auth,
    client_ip,
    hash_password,
    password_problem,
    principal_of,
    public_user,
    request_ua,
    role_permissions,
    verify_password,
    write_audit,
)
from app.domains.notifications.service import smtp_enabled

router = APIRouter()

@router.post("/api/v1/auth/login")
def auth_login(payload: dict[str, Any], request: Request = None):
    username = str(payload.get("username") or "").strip().lower()[:60]
    password = str(payload.get("password") or "")
    otp = str(payload.get("otp") or "").strip()
    if not username or not password:
        raise HTTPException(status_code=400, detail="Username dan password wajib diisi.")
    now_dt = _now(); now = now_dt.isoformat()
    ip, ua = client_ip(request), request_ua(request)
    # Kegagalan dicatat & disimpan dulu, baru error dilempar di luar transaksi
    # (raise di dalam "with db()" akan membatalkan penghitung gagal dan log-nya).
    error: HTTPException | JSONResponse | None = None
    token = expires = ""
    fresh = None
    with db() as conn:
        conn.execute("DELETE FROM user_sessions WHERE expires_at<=?", (now,))
        row = conn.execute("SELECT * FROM users WHERE username=?", (username,)).fetchone()
        who = {**(dict(row) if row else {"username": username}), "ip": ip, "ua": ua}
        pending_request = None if row else conn.execute(
            "SELECT * FROM account_requests WHERE username=? AND status IN ('pending','rejected') ORDER BY created_at DESC LIMIT 1",
            (username,)).fetchone()
        if _ip_login_blocked(conn, ip):
            write_audit(conn, who, "login_blocked_ip", f"lebih dari {LOGIN_IP_MAX_FAILURES} percobaan gagal dari IP ini dalam {LOGIN_IP_WINDOW_MINUTES} menit")
            error = HTTPException(status_code=429, detail=f"Terlalu banyak percobaan login gagal dari perangkat/jaringan ini. Coba lagi dalam {LOGIN_IP_WINDOW_MINUTES} menit.")
        elif not row and pending_request and verify_password(password, pending_request["password_hash"]):
            if pending_request["status"] == "pending":
                error = HTTPException(status_code=403, detail="Pendaftaran akun Anda masih menunggu persetujuan admin.")
            else:
                reason = pending_request["decision_note"]
                error = HTTPException(status_code=403, detail="Pendaftaran akun ditolak" + (f": {reason}" if reason else "") + ". Hubungi admin atau daftar ulang.")
        elif not row:
            verify_password(password, _DUMMY_HASH)  # samakan waktu respons
            write_audit(conn, who, "login_failed", "username tidak terdaftar")
            error = HTTPException(status_code=401, detail="Username atau password salah.")
        elif row["locked_until"] and row["locked_until"] > now:
            write_audit(conn, who, "login_failed", "akun sedang dikunci")
            error = HTTPException(status_code=429, detail=f"Akun dikunci sementara karena terlalu banyak percobaan gagal. Coba lagi setelah {_wib_clock(datetime.fromisoformat(row['locked_until']))}.")
        elif not verify_password(password, row["password_hash"]):
            failures = row["failed_attempts"] + 1
            locked_until = (now_dt + timedelta(minutes=LOCK_MINUTES)).isoformat() if failures >= LOCK_AFTER_FAILURES else ""
            conn.execute("UPDATE users SET failed_attempts=?, locked_until=? WHERE id=?", (0 if locked_until else failures, locked_until, row["id"]))
            write_audit(conn, who, "login_failed", f"akun dikunci {LOCK_MINUTES} menit" if locked_until else f"percobaan gagal ke-{failures}")
            error = (HTTPException(status_code=429, detail=f"Terlalu banyak percobaan gagal. Akun dikunci {LOCK_MINUTES} menit.")
                     if locked_until else HTTPException(status_code=401, detail="Username atau password salah."))
        elif not row["is_active"]:
            write_audit(conn, who, "login_failed", "akun nonaktif")
            error = HTTPException(status_code=403, detail="Akun ini dinonaktifkan. Hubungi admin.")
        elif row["totp_enabled"] and not otp:
            error = JSONResponse(status_code=401, content={"detail": "Masukkan kode verifikasi dua langkah dari aplikasi authenticator Anda.", "otp_required": True})
        else:
            otp_ok, otp_step, used_recovery = True, 0, False
            if row["totp_enabled"]:
                otp_step = totp_verify(row["totp_secret"], otp, int(row["totp_last_step"] or 0))
                if not otp_step:
                    used_recovery = use_recovery_code(conn, row, otp)
                    otp_ok = used_recovery
            if not otp_ok:
                failures = row["failed_attempts"] + 1
                locked_until = (now_dt + timedelta(minutes=LOCK_MINUTES)).isoformat() if failures >= LOCK_AFTER_FAILURES else ""
                conn.execute("UPDATE users SET failed_attempts=?, locked_until=? WHERE id=?", (0 if locked_until else failures, locked_until, row["id"]))
                write_audit(conn, who, "login_failed", "kode verifikasi dua langkah salah")
                error = JSONResponse(status_code=401, content={"detail": "Kode verifikasi salah atau sudah dipakai.", "otp_required": True})
            else:
                token = secrets.token_urlsafe(32)
                expires = (now_dt + timedelta(hours=SESSION_HOURS)).isoformat()
                conn.execute("INSERT INTO user_sessions(token_hash,user_id,created_at,expires_at,last_seen_at,user_agent,ip) VALUES(?,?,?,?,?,?,?)",
                             (_token_hash(token), row["id"], now, expires, now, ua, ip))
                conn.execute("UPDATE users SET failed_attempts=0, locked_until='', last_login_at=?" + (", totp_last_step=?" if otp_step else "") + " WHERE id=?",
                             (now, otp_step, row["id"]) if otp_step else (now, row["id"]))
                write_audit(conn, who, "login", "dengan kode pemulihan" if used_recovery else ("dengan verifikasi dua langkah" if row["totp_enabled"] else ""))
                fresh = conn.execute("SELECT * FROM users WHERE id=?", (row["id"],)).fetchone()
    if isinstance(error, JSONResponse):
        return error
    if error is not None:
        raise error
    perms = role_permissions(fresh["role"], bool(fresh["is_owner"]), override=_json_dict(fresh["access_override"]))
    return {"ok": True, "token": token, "expires_at": expires, "idle_minutes": SESSION_IDLE_MINUTES,
            "user": public_user(fresh), "permissions": perms}


@router.get("/api/v1/auth/me", dependencies=[Depends(auth)])
def auth_me(request: Request = None):
    principal = principal_of(request) or {}
    with db() as conn:
        row = conn.execute("SELECT * FROM users WHERE id=?", (principal.get("id", ""),)).fetchone()
        if not row:
            raise HTTPException(status_code=401, detail="Sesi tidak valid. Silakan login kembali.")
        perms = role_permissions(row["role"], bool(row["is_owner"]), override=_json_dict(row["access_override"]))
        result = {"user": public_user(row), "permissions": perms, "idle_minutes": SESSION_IDLE_MINUTES,
                  "smtp_enabled": smtp_enabled(),
                  "unread_notifications": conn.execute("SELECT COUNT(*) FROM notifications WHERE user_id=? AND read_at=''", (row["id"],)).fetchone()[0]}
        if perms["access"].get("approvals") in ("view", "edit"):
            result["pending_requests"] = _pending_approval_count(conn, principal)
    return result


@router.post("/api/v1/auth/logout", dependencies=[Depends(auth)])
def auth_logout(request: Request = None):
    principal = principal_of(request) or {}
    with db() as conn:
        conn.execute("DELETE FROM user_sessions WHERE token_hash=?", (principal.get("token_hash", ""),))
        write_audit(conn, principal, "logout", "")
    return {"ok": True}


@router.post("/api/v1/auth/change-password", dependencies=[Depends(auth)])
def auth_change_password(payload: dict[str, Any], request: Request = None):
    principal = principal_of(request) or {}
    current = str(payload.get("current_password") or "")
    new = str(payload.get("new_password") or "")
    with db() as conn:
        row = conn.execute("SELECT * FROM users WHERE id=?", (principal.get("id", ""),)).fetchone()
        if not row:
            raise HTTPException(status_code=401, detail="Sesi tidak valid. Silakan login kembali.")
        if not verify_password(current, row["password_hash"]):
            raise HTTPException(status_code=400, detail="Password saat ini salah.")
        problem = password_problem(new, row["username"])
        if problem:
            raise HTTPException(status_code=400, detail=problem)
        if verify_password(new, row["password_hash"]):
            raise HTTPException(status_code=400, detail="Password baru harus berbeda dari password lama.")
        now = utc_now()
        conn.execute("UPDATE users SET password_hash=?, must_change_password=0, pending_activation=0, password_changed_at=?, updated_at=? WHERE id=?",
                     (hash_password(new), now, now, row["id"]))
        # Keluarkan sesi lain milik akun ini; sesi yang sedang dipakai tetap aktif.
        conn.execute("DELETE FROM user_sessions WHERE user_id=? AND token_hash<>?", (row["id"], principal.get("token_hash", "")))
        write_audit(conn, principal, "password_changed", "", "user", row["id"])
        fresh = conn.execute("SELECT * FROM users WHERE id=?", (row["id"],)).fetchone()
    return {"ok": True, "user": public_user(fresh)}
