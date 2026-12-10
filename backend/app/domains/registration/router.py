"""Endpoint HTTP domain registration. Logika ada di modul service domain ini."""
from __future__ import annotations

import hmac
import re
import uuid
from datetime import timedelta
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request

from app.core.database import db, utc_now
from app.domains.auth.service import (
    OWNER_SETUP_CODE,
    ROLE_LABELS,
    ROLE_RELATION_OFFICER,
    _active_relation_officer_count,
    _now,
    auth,
    client_ip,
    deny,
    hash_password,
    password_problem,
    principal_of,
    public_user,
    refresh_roles,
    request_ua,
    write_audit,
)
from app.domains.notifications.service import _valid_email, notify_users, send_email, users_with_access
from app.domains.registration.service import (
    MAX_PENDING_REQUESTS,
    MAX_REQUESTS_PER_IP_PER_HOUR,
    REGISTRABLE_ROLES,
    _pending_request,
    expire_stale_requests,
    public_request,
)
from app.domains.users.service import _clean_display_name, _clean_role, _clean_username

router = APIRouter()

@router.post("/api/v1/auth/register")
def register_account(payload: dict[str, Any], request: Request = None):
    """Publik: ajukan akun baru. Akun baru bisa dipakai setelah disetujui admin."""
    username = _clean_username(payload.get("username"))
    display_name = _clean_display_name(payload.get("display_name"))
    role = str(payload.get("requested_role") or "").strip()
    note = re.sub(r"\s+", " ", str(payload.get("note") or "").strip())[:300]
    email = _valid_email(payload.get("email"))
    password = str(payload.get("password") or "")
    problem = password_problem(password, username)
    if problem:
        raise HTTPException(status_code=400, detail=problem)
    ip = client_ip(request)
    now_dt = _now(); now = now_dt.isoformat()
    with db() as conn:
        # Kunci tulis sejak awal: dua pendaftaran pertama yang masuk bersamaan tidak boleh sama-sama menjadi pemilik.
        conn.execute("BEGIN IMMEDIATE")
        if _active_relation_officer_count(conn) == 0:
            if OWNER_SETUP_CODE and not hmac.compare_digest(str(payload.get("setup_code") or "").encode("utf-8"), OWNER_SETUP_CODE.encode("utf-8")):
                raise HTTPException(status_code=403, detail="Kode setup salah. Kode ada di pengaturan OWNER_SETUP_CODE pada file .env server.")
            if conn.execute("SELECT 1 FROM users WHERE username=?", (username,)).fetchone():
                raise HTTPException(status_code=409, detail="Username sudah dipakai akun lain. Gunakan username lain untuk akun Relation Officer utama.")
            conn.execute("UPDATE users SET is_owner=0 WHERE is_owner=1")  # jaga: hanya satu akun kunci
            user_id = str(uuid.uuid4()); pw_hash = hash_password(password)
            conn.execute("""INSERT INTO users(id,username,display_name,role,password_hash,is_active,must_change_password,is_owner,password_changed_at,created_at,updated_at,email)
                VALUES(?,?,?,?,?,1,0,1,?,?,?,?)""", (user_id, username, display_name, ROLE_RELATION_OFFICER, pw_hash, now, now, now, email))
            conn.execute("""INSERT INTO account_requests(id,username,display_name,requested_role,password_hash,note,status,created_at,decided_at,decided_by,decision_note,approved_role,client_ip,email)
                VALUES(?,?,?,?,?,?,'approved',?,?,?,?,?,?,?)""", (str(uuid.uuid4()), username, display_name, ROLE_RELATION_OFFICER, pw_hash, note, now, now,
                "sistem", "Belum ada Relation Officer aktif — otomatis menjadi Relation Officer utama (akun kunci)", ROLE_RELATION_OFFICER, ip, email))
            write_audit(conn, {"id": user_id, "username": username, "role": ROLE_RELATION_OFFICER, "ip": ip, "ua": request_ua(request)},
                        "owner_registered", {"name": display_name}, "user", user_id)
            return {"ok": True, "status": "approved", "first_account": True, "role": ROLE_RELATION_OFFICER,
                    "message": "Akun Relation Officer utama (akun kunci) berhasil dibuat. Silakan masuk."}
        expire_stale_requests(conn)
        if role not in REGISTRABLE_ROLES:
            raise HTTPException(status_code=400, detail="Pilih peran Personalia, Recruitment, atau Tim BPJS.")
        if conn.execute("SELECT 1 FROM users WHERE username=?", (username,)).fetchone() or \
           conn.execute("SELECT 1 FROM account_requests WHERE username=? AND status='pending'", (username,)).fetchone():
            raise HTTPException(status_code=409, detail="Username sudah dipakai atau sedang menunggu persetujuan. Gunakan username lain.")
        if conn.execute("SELECT COUNT(*) FROM account_requests WHERE status='pending'").fetchone()[0] >= MAX_PENDING_REQUESTS:
            raise HTTPException(status_code=429, detail="Terlalu banyak pendaftaran menunggu persetujuan. Hubungi admin.")
        if ip and conn.execute("SELECT COUNT(*) FROM account_requests WHERE client_ip=? AND created_at>?",
                               (ip, (now_dt - timedelta(hours=1)).isoformat())).fetchone()[0] >= MAX_REQUESTS_PER_IP_PER_HOUR:
            raise HTTPException(status_code=429, detail="Terlalu banyak pendaftaran dari perangkat ini. Coba lagi nanti.")
        request_id = str(uuid.uuid4())
        conn.execute("""INSERT INTO account_requests(id,username,display_name,requested_role,password_hash,note,status,created_at,client_ip,email)
            VALUES(?,?,?,?,?,?,'pending',?,?,?)""", (request_id, username, display_name, role, hash_password(password), note, now, ip, email))
        write_audit(conn, {"username": username, "ip": ip, "ua": request_ua(request)}, "registration_submitted",
                    {"role": ROLE_LABELS[role], "name": display_name}, "account_request", request_id)
        notify_users(conn, users_with_access(conn, "approvals", "edit"), "Pendaftaran akun baru menunggu persetujuan",
                     f"{display_name} ({username}) mendaftar sebagai {ROLE_LABELS[role]}.", "settings:approvals", "approval", email=True)
    return {"ok": True, "id": request_id, "status": "pending",
            "message": "Pendaftaran terkirim. Akun dapat dipakai setelah disetujui admin."}


@router.get("/api/v1/auth/requests", dependencies=[Depends(auth)])
def list_account_requests(status: str | None = "pending", limit: int = 100):
    limit = max(1, min(int(limit or 100), 500))
    with db() as conn:
        expire_stale_requests(conn)
        if status in ("pending", "approved", "rejected"):
            rows = conn.execute("SELECT * FROM account_requests WHERE status=? ORDER BY created_at DESC LIMIT ?", (status, limit)).fetchall()
        else:
            rows = conn.execute("SELECT * FROM account_requests ORDER BY created_at DESC LIMIT ?", (limit,)).fetchall()
        pending = conn.execute("SELECT COUNT(*) FROM account_requests WHERE status='pending'").fetchone()[0]
    return {"items": [public_request(r) for r in rows], "pending": pending}


@router.post("/api/v1/auth/requests/{request_id}/approve", dependencies=[Depends(auth)])
def approve_account_request(request_id: str, payload: dict[str, Any] | None = None, request: Request = None):
    payload = payload or {}
    principal = principal_of(request) or {}
    with db() as conn:
        refresh_roles(conn)
        row = _pending_request(conn, request_id)
        role = _clean_role(payload.get("role") or row["requested_role"])
        # V54: penyetuju selain akun kunci hanya boleh memberi peran pendaftaran biasa (bukan Relation Officer / peran tambahan).
        if not principal.get("is_owner") and role not in REGISTRABLE_ROLES:
            raise deny(principal, request, "Hanya akun kunci yang dapat memberi peran Relation Officer atau peran tambahan.")
        display_name = _clean_display_name(payload.get("display_name") or row["display_name"])
        if conn.execute("SELECT 1 FROM users WHERE username=?", (row["username"],)).fetchone():
            raise HTTPException(status_code=409, detail="Username ini sudah dipakai akun lain. Tolak pendaftaran ini.")
        now = utc_now(); user_id = str(uuid.uuid4())
        # Password dibuat sendiri oleh pendaftar, jadi tidak wajib diganti saat login pertama.
        conn.execute("""INSERT INTO users(id,username,display_name,role,password_hash,is_active,must_change_password,password_changed_at,created_at,updated_at,email)
            VALUES(?,?,?,?,?,1,0,?,?,?,?)""", (user_id, row["username"], display_name, role, row["password_hash"], now, now, now, row["email"]))
        conn.execute("""UPDATE account_requests SET status='approved', decided_at=?, decided_by=?, approved_role=?, display_name=?,
            decision_note=? WHERE id=?""", (now, principal.get("username", ""), role, display_name, str(payload.get("note") or "")[:300], request_id))
        write_audit(conn, principal, "registration_approved", {"username": row["username"], "role": ROLE_LABELS[role],
                    **({"requested": ROLE_LABELS.get(row["requested_role"], row["requested_role"])} if role != row["requested_role"] else {})},
                    "account_request", request_id)
        if row["email"]:
            send_email(row["email"], "[Dokumentasi Shelter] Pendaftaran disetujui",
                       f"Halo {display_name},\n\nPendaftaran akun {row['username']} disetujui sebagai {ROLE_LABELS[role]}. Silakan masuk ke dashboard.")
        user = conn.execute("SELECT * FROM users WHERE id=?", (user_id,)).fetchone()
    return {"ok": True, "user": public_user(user)}


@router.post("/api/v1/auth/requests/{request_id}/reject", dependencies=[Depends(auth)])
def reject_account_request(request_id: str, payload: dict[str, Any] | None = None, request: Request = None):
    payload = payload or {}
    principal = principal_of(request) or {}
    reason = re.sub(r"\s+", " ", str(payload.get("reason") or "").strip())[:300]
    with db() as conn:
        row = _pending_request(conn, request_id)
        conn.execute("UPDATE account_requests SET status='rejected', decided_at=?, decided_by=?, decision_note=? WHERE id=?",
                     (utc_now(), principal.get("username", ""), reason, request_id))
        write_audit(conn, principal, "registration_rejected", {"username": row["username"], **({"reason": reason} if reason else {})},
                    "account_request", request_id)
        if row["email"]:
            send_email(row["email"], "[Dokumentasi Shelter] Pendaftaran ditolak",
                       f"Pendaftaran akun {row['username']} ditolak." + (f" Alasan: {reason}" if reason else ""))
    return {"ok": True, "id": request_id, "status": "rejected"}
