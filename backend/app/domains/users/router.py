"""Endpoint HTTP domain users. Logika ada di modul service domain ini."""
from __future__ import annotations

import json
import re
import uuid
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request

from app.core import dbcompat as dbapi
from app.core.database import db, utc_now
from app.domains.approvals.service import _change_response, submit_change_request
from app.domains.auth.credentials import activation_url, create_password_token
from app.domains.auth.service import (
    ACCESS_LEVELS,
    ACCESS_MENUS,
    ACTIVATION_HOURS,
    MENU_LABELS,
    OWNER_SETUP_CODE,
    ROLE_LABELS,
    ROLE_RELATION_OFFICER,
    _active_relation_officer_count,
    _clean_access_matrix,
    _clean_override,
    _json_dict,
    _json_list,
    auth,
    deny,
    enforce_owner_is_relation_officer,
    load_role_access,
    principal_of,
    public_user,
    refresh_roles,
    role_permissions,
    unusable_password_hash,
    write_audit,
)
from app.domains.notifications.service import _valid_email, notify_users, send_email, smtp_enabled
from app.domains.registration.service import REGISTRABLE_ROLES
from app.domains.users.service import (
    _active_relation_officers,
    _clean_display_name,
    _clean_role,
    _clean_site_scope,
    _clean_username,
)

router = APIRouter()

@router.get("/api/v1/auth/users", dependencies=[Depends(auth)])
def list_users(include_hidden: bool = False):
    with db() as conn:
        refresh_roles(conn)
        where = "" if include_hidden else "WHERE is_hidden=0"
        rows = conn.execute(f"SELECT * FROM users {where} ORDER BY CASE role WHEN 'relation_officer' THEN 0 ELSE 1 END, username").fetchall()
        hidden = conn.execute("SELECT COUNT(*) FROM users WHERE is_hidden=1").fetchone()[0]
        matrix = load_role_access(conn)
    items = []
    for r in rows:
        item = public_user(r)
        item["effective_access"] = role_permissions(r["role"], bool(r["is_owner"]), matrix, _json_dict(r["access_override"]))["access"]
        items.append(item)
    return {"items": items, "hidden_count": hidden, "smtp_enabled": smtp_enabled(),
            "roles": [{"value": k, "label": v} for k, v in ROLE_LABELS.items()]}


@router.delete("/api/v1/auth/users/{user_id}", dependencies=[Depends(auth)])
def delete_user(user_id: str, mode: str = "hide", request: Request = None):
    """V47: hapus akun (khusus akun kunci). mode=hide | permanent | restore."""
    if mode not in ("hide", "permanent", "restore"):
        raise HTTPException(status_code=400, detail="Mode hapus harus hide, permanent, atau restore.")
    actor = principal_of(request) or {}
    with db() as conn:
        row = conn.execute("SELECT * FROM users WHERE id=?", (user_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Akun tidak ditemukan.")
        if row["id"] == actor.get("id") or row["is_owner"]:
            raise HTTPException(status_code=409, detail="Akun kunci tidak dapat dihapus. Serahkan status akun kunci terlebih dahulu.")
        if mode == "restore":
            conn.execute("UPDATE users SET is_hidden=0, updated_at=? WHERE id=?", (utc_now(), user_id))
            write_audit(conn, actor, "user_restored", {"username": row["username"]}, "user", user_id)
            return {"ok": True, "mode": mode}
        if row["role"] == ROLE_RELATION_OFFICER and row["is_active"] and _active_relation_officers(conn, excluding=user_id) == 0:
            raise HTTPException(status_code=409, detail="Harus ada minimal satu akun Relation Officer yang aktif.")
        conn.execute("DELETE FROM user_sessions WHERE user_id=?", (user_id,))
        conn.execute("UPDATE password_tokens SET used_at=? WHERE user_id=? AND used_at=''", (utc_now(), user_id))
        if mode == "hide":
            conn.execute("UPDATE users SET is_hidden=1, is_active=0, is_backup_owner=0, updated_at=? WHERE id=?", (utc_now(), user_id))
            write_audit(conn, actor, "user_hidden", {"username": row["username"], "role": row["role"]}, "user", user_id)
        else:
            conn.execute("DELETE FROM users WHERE id=?", (user_id,))
            write_audit(conn, actor, "user_deleted", {"username": row["username"], "role": row["role"], "display_name": row["display_name"]}, "user", user_id)
    return {"ok": True, "mode": mode}


@router.get("/api/v1/auth/role-access", dependencies=[Depends(auth)])
def get_role_access():
    with db() as conn:
        matrix = load_role_access(conn)
        roles = [dict(r) for r in conn.execute("SELECT key, label, is_builtin, description FROM roles ORDER BY is_builtin DESC, created_at").fetchall()]
        pending = conn.execute("SELECT id, requested_by, created_at FROM change_requests WHERE kind='role_access' AND status='pending' ORDER BY created_at DESC LIMIT 1").fetchone()
    defaults = _clean_access_matrix(None)
    return {"menus": list(ACCESS_MENUS), "menu_labels": MENU_LABELS, "levels": list(ACCESS_LEVELS),
            "roles": [{"value": r["key"], "label": r["label"], "is_builtin": bool(r["is_builtin"]), "description": r["description"]} for r in roles],
            "matrix": matrix, "defaults": defaults, "pending_change": dict(pending) if pending else None}


@router.put("/api/v1/auth/role-access", dependencies=[Depends(auth)])
def put_role_access(payload: dict[str, Any], request: Request = None):
    actor = principal_of(request) or {}
    with db() as conn:
        refresh_roles(conn)
        matrix = _clean_access_matrix((payload or {}).get("matrix"))
        before = load_role_access(conn)
        diff = [f"{ROLE_LABELS.get(r, r)} · {MENU_LABELS.get(m, m)}: {before.get(r, {}).get(m)}→{matrix[r][m]}"
                for r in matrix for m in ACCESS_MENUS if before.get(r, {}).get(m) != matrix[r][m]]
        if not diff:
            return {"ok": True, "matrix": matrix, "changes": [], "pending": False}
        req = submit_change_request(conn, actor, "role_access", "matrix", "Hak akses peran", "; ".join(diff)[:500], {"matrix": matrix})
    return _change_response(req, extra={"matrix": matrix, "changes": diff})


# ---------- V54: peran tambahan ----------
@router.get("/api/v1/auth/roles", dependencies=[Depends(auth)])
def list_roles():
    with db() as conn:
        refresh_roles(conn)
        rows = conn.execute("""SELECT r.*, (SELECT COUNT(*) FROM users u WHERE u.role=r.key AND u.is_hidden=0) AS user_count
            FROM roles r ORDER BY is_builtin DESC, created_at""").fetchall()
    return {"items": [{**dict(r), "is_builtin": bool(r["is_builtin"])} for r in rows]}


@router.post("/api/v1/auth/roles", dependencies=[Depends(auth)])
def create_role(payload: dict[str, Any], request: Request = None):
    label = _clean_display_name(payload.get("label"))
    key = re.sub(r"[^a-z0-9]+", "_", label.lower()).strip("_")[:30] or "peran"
    description = str(payload.get("description") or "").strip()[:200]
    copy_from = str(payload.get("copy_from") or "")
    with db() as conn:
        base, n = key, 2
        while conn.execute("SELECT 1 FROM roles WHERE key=?", (key,)).fetchone():
            key = f"{base}_{n}"; n += 1
        if conn.execute("SELECT 1 FROM roles WHERE lower(label)=?", (label.lower(),)).fetchone():
            raise HTTPException(status_code=409, detail="Nama peran sudah dipakai.")
        conn.execute("INSERT INTO roles(key,label,is_builtin,description,created_at) VALUES(?,?,0,?,?)", (key, label, description, utc_now()))
        refresh_roles(conn)
        matrix = load_role_access(conn)
        if copy_from in matrix:
            matrix[key] = dict(matrix[copy_from])
            conn.execute("INSERT INTO app_meta(key,value,updated_at) VALUES('role_access',?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at",
                         (json.dumps(matrix), utc_now()))
        write_audit(conn, principal_of(request), "role_created", {"role": label, "key": key, "copy_from": copy_from}, "role", key)
    return {"ok": True, "key": key, "label": label}


@router.patch("/api/v1/auth/roles/{role_key}", dependencies=[Depends(auth)])
def update_role(role_key: str, payload: dict[str, Any], request: Request = None):
    with db() as conn:
        row = conn.execute("SELECT * FROM roles WHERE key=?", (role_key,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Peran tidak ditemukan.")
        label = _clean_display_name(payload.get("label", row["label"]))
        description = str(payload.get("description", row["description"]) or "").strip()[:200]
        if conn.execute("SELECT 1 FROM roles WHERE lower(label)=? AND key<>?", (label.lower(), role_key)).fetchone():
            raise HTTPException(status_code=409, detail="Nama peran sudah dipakai.")
        conn.execute("UPDATE roles SET label=?, description=? WHERE key=?", (label, description, role_key))
        write_audit(conn, principal_of(request), "role_updated", {"key": role_key, "label": label}, "role", role_key)
        refresh_roles(conn)
    return {"ok": True}


@router.delete("/api/v1/auth/roles/{role_key}", dependencies=[Depends(auth)])
def delete_role(role_key: str, request: Request = None):
    with db() as conn:
        row = conn.execute("SELECT * FROM roles WHERE key=?", (role_key,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Peran tidak ditemukan.")
        if row["is_builtin"]:
            raise HTTPException(status_code=400, detail="Peran bawaan tidak dapat dihapus.")
        used = conn.execute("SELECT COUNT(*) FROM users WHERE role=?", (role_key,)).fetchone()[0]
        if used:
            raise HTTPException(status_code=409, detail=f"Peran masih dipakai {used} akun. Pindahkan akunnya ke peran lain terlebih dahulu.")
        conn.execute("DELETE FROM roles WHERE key=?", (role_key,))
        write_audit(conn, principal_of(request), "role_deleted", {"key": role_key, "label": row["label"]}, "role", role_key)
        refresh_roles(conn)
    return {"ok": True}


@router.post("/api/v1/auth/users", dependencies=[Depends(auth)])
def create_user(payload: dict[str, Any], request: Request = None):
    """V54: akun baru tidak diberi password sementara. Admin menerima tautan aktivasi sekali pakai
    (berlaku ACTIVATION_HOURS jam) lalu pengguna membuat password sendiri."""
    username = _clean_username(payload.get("username"))
    role = _clean_role(payload.get("role"))
    display_name = _clean_display_name(payload.get("display_name"), ROLE_LABELS[role])
    email = _valid_email(payload.get("email"))
    now = utc_now(); user_id = str(uuid.uuid4())
    actor = principal_of(request) or {}
    try:
        with db() as conn:
            sites = _clean_site_scope(conn, payload.get("site_scope"))
            override = _clean_override(payload.get("access_override"))
            conn.execute("""INSERT INTO users(id,username,display_name,role,password_hash,is_active,must_change_password,created_at,updated_at,
                email,site_scope,access_override,pending_activation) VALUES(?,?,?,?,?,1,1,?,?,?,?,?,1)""",
                         (user_id, username, display_name, role, unusable_password_hash(), now, now, email, json.dumps(sites), json.dumps(override)))
            token = create_password_token(conn, user_id, "activate", actor.get("username", ""))
            link = activation_url(request, token)
            emailed = send_email(email, "[Dokumentasi Shelter] Aktivasi akun",
                                 f"Halo {display_name},\n\nAkun Anda ({username}) sudah dibuat. Buka tautan berikut dalam {ACTIVATION_HOURS} jam untuk membuat password:\n{link}") if email else False
            write_audit(conn, actor, "user_created", {"username": username, "role": role, "sites": sites, "emailed": emailed}, "user", user_id)
            row = conn.execute("SELECT * FROM users WHERE id=?", (user_id,)).fetchone()
    except dbapi.IntegrityError:
        raise HTTPException(status_code=409, detail="Username sudah dipakai.")
    return {"ok": True, "user": public_user(row), "activation_url": link, "expires_hours": ACTIVATION_HOURS, "emailed": emailed}


@router.patch("/api/v1/auth/users/{user_id}", dependencies=[Depends(auth)])
def update_user(user_id: str, payload: dict[str, Any], request: Request = None):
    allowed = {"display_name", "role", "is_active", "unlock", "email", "access_override", "site_scope"}
    if not payload or set(payload) - allowed:
        raise HTTPException(status_code=400, detail="Field perubahan akun tidak valid.")
    with db() as conn:
        refresh_roles(conn)
        row = conn.execute("SELECT * FROM users WHERE id=?", (user_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Akun tidak ditemukan.")
        actor_id = (principal_of(request) or {}).get("id", "")
        if row["is_owner"]:
            if actor_id != row["id"]:
                raise HTTPException(status_code=403, detail="Akun kunci hanya dapat diubah oleh pemiliknya.")
            if payload.get("role", row["role"]) != row["role"] or payload.get("is_active", True) is False:
                raise HTTPException(status_code=409, detail="Serahkan status akun kunci ke Relation Officer lain sebelum mengubah peran atau menonaktifkan akun ini.")
        display_name = _clean_display_name(payload.get("display_name", row["display_name"]))
        role = _clean_role(payload.get("role", row["role"]))
        active = payload.get("is_active", bool(row["is_active"]))
        if not isinstance(active, bool):
            raise HTTPException(status_code=400, detail="is_active harus true/false.")
        email = _valid_email(payload.get("email", row["email"]))
        override = _clean_override(payload["access_override"]) if "access_override" in payload else _json_dict(row["access_override"])
        sites = _clean_site_scope(conn, payload["site_scope"]) if "site_scope" in payload else _json_list(row["site_scope"])
        losing_ro = row["role"] == ROLE_RELATION_OFFICER and row["is_active"] and (role != ROLE_RELATION_OFFICER or not active)
        if losing_ro and _active_relation_officers(conn, excluding=user_id) == 0:
            raise HTTPException(status_code=409, detail="Harus ada minimal satu akun Relation Officer yang aktif.")
        sets = "display_name=?, role=?, is_active=?, email=?, access_override=?, site_scope=?, updated_at=?"
        vals: list[Any] = [display_name, role, 1 if active else 0, email, json.dumps(override), json.dumps(sites), utc_now()]
        if payload.get("unlock"):
            sets += ", failed_attempts=0, locked_until=''"
        conn.execute(f"UPDATE users SET {sets} WHERE id=?", [*vals, user_id])
        old = {"display_name": row["display_name"], "role": row["role"], "is_active": bool(row["is_active"]), "email": row["email"],
               "access_override": _json_dict(row["access_override"]), "site_scope": _json_list(row["site_scope"])}
        new = {"display_name": display_name, "role": role, "is_active": active, "email": email, "access_override": override, "site_scope": sites}
        changes = {k: [old[k], new[k]] for k in new if old[k] != new[k]}
        if any(k in changes for k in ("role", "is_active", "access_override", "site_scope")):
            # Hak akses berubah: wajib login ulang (sesi yang sedang dipakai pengubah tidak ikut diakhiri).
            conn.execute("DELETE FROM user_sessions WHERE user_id=? AND token_hash<>?", (user_id, (principal_of(request) or {}).get("token_hash", "")))
        if payload.get("unlock"):
            changes["unlock"] = True
        enforce_owner_is_relation_officer(conn)
        write_audit(conn, principal_of(request), "user_updated", {"username": row["username"], "changes": changes}, "user", user_id)
        fresh = conn.execute("SELECT * FROM users WHERE id=?", (user_id,)).fetchone()
    return {"ok": True, "user": public_user(fresh)}


@router.post("/api/v1/auth/users/{user_id}/reset-password", dependencies=[Depends(auth)])
def reset_user_password(user_id: str, payload: dict[str, Any] | None = None, request: Request = None):
    """V54: reset menghasilkan tautan sekali pakai (bukan password sementara). Password lama langsung tidak berlaku."""
    actor = principal_of(request) or {}
    with db() as conn:
        row = conn.execute("SELECT * FROM users WHERE id=?", (user_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Akun tidak ditemukan.")
        if row["is_owner"] and actor.get("id", "") != row["id"]:
            raise HTTPException(status_code=403, detail="Password akun kunci tidak dapat direset oleh akun lain. Gunakan akun kunci cadangan atau skrip reset_owner_password.py di server.")
        now = utc_now()
        conn.execute("""UPDATE users SET password_hash=?, must_change_password=1, pending_activation=1, failed_attempts=0, locked_until='',
            updated_at=? WHERE id=?""", (unusable_password_hash(), now, user_id))
        conn.execute("DELETE FROM user_sessions WHERE user_id=?", (user_id,))
        token = create_password_token(conn, user_id, "reset", actor.get("username", ""))
        link = activation_url(request, token)
        emailed = send_email(row["email"], "[Dokumentasi Shelter] Reset password",
                             f"Halo {row['display_name']},\n\nAdmin mereset password Anda. Buka tautan berikut dalam {ACTIVATION_HOURS} jam untuk membuat password baru:\n{link}") if row["email"] else False
        write_audit(conn, actor, "password_reset", {"username": row["username"], "emailed": emailed}, "user", user_id)
    return {"ok": True, "username": row["username"], "activation_url": link, "expires_hours": ACTIVATION_HOURS, "emailed": emailed}


@router.post("/api/v1/auth/users/{user_id}/transfer-owner", dependencies=[Depends(auth)])
def transfer_owner(user_id: str, request: Request = None):
    """Pemilik akun kunci menyerahkan status kunci ke Relation Officer aktif lain."""
    principal = principal_of(request) or {}
    with db() as conn:
        actor = conn.execute("SELECT * FROM users WHERE id=?", (principal.get("id", ""),)).fetchone()
        if not actor or not actor["is_owner"]:
            raise HTTPException(status_code=403, detail="Hanya pemilik akun kunci yang dapat menyerahkan status kunci.")
        target = conn.execute("SELECT * FROM users WHERE id=?", (user_id,)).fetchone()
        if not target:
            raise HTTPException(status_code=404, detail="Akun tidak ditemukan.")
        if target["id"] == actor["id"]:
            raise HTTPException(status_code=400, detail="Akun ini sudah menjadi akun kunci.")
        if target["role"] != ROLE_RELATION_OFFICER or not target["is_active"]:
            raise HTTPException(status_code=400, detail="Status kunci hanya dapat diserahkan ke akun Relation Officer yang aktif.")
        now = utc_now()
        conn.execute("UPDATE users SET is_owner=0, updated_at=? WHERE id=?", (now, actor["id"]))
        conn.execute("UPDATE users SET is_owner=1, is_backup_owner=0, updated_at=? WHERE id=?", (now, target["id"]))
        write_audit(conn, principal, "owner_transferred", {"from": actor["username"], "to": target["username"]}, "user", target["id"])
    return {"ok": True, "owner": target["username"]}


@router.post("/api/v1/auth/users/{user_id}/backup-owner", dependencies=[Depends(auth)])
def set_backup_owner(user_id: str, payload: dict[str, Any], request: Request = None):
    """V54: akun kunci menunjuk satu Relation Officer aktif sebagai akun kunci cadangan."""
    enabled = payload.get("enabled")
    if not isinstance(enabled, bool):
        raise HTTPException(status_code=400, detail="enabled harus true/false.")
    with db() as conn:
        target = conn.execute("SELECT * FROM users WHERE id=?", (user_id,)).fetchone()
        if not target:
            raise HTTPException(status_code=404, detail="Akun tidak ditemukan.")
        if enabled and (target["role"] != ROLE_RELATION_OFFICER or not target["is_active"] or target["is_owner"]):
            raise HTTPException(status_code=400, detail="Akun kunci cadangan harus Relation Officer aktif selain akun kunci.")
        if enabled:
            conn.execute("UPDATE users SET is_backup_owner=0 WHERE is_backup_owner=1")
        conn.execute("UPDATE users SET is_backup_owner=?, updated_at=? WHERE id=?", (1 if enabled else 0, utc_now(), user_id))
        write_audit(conn, principal_of(request), "backup_owner_set" if enabled else "backup_owner_cleared", {"username": target["username"]}, "user", user_id)
    return {"ok": True}


@router.post("/api/v1/auth/owner/recovery-link", dependencies=[Depends(auth)])
def owner_recovery_link(request: Request = None):
    """V54: akun kunci cadangan membuat tautan reset password untuk akun kunci (mis. pemilik lupa password)."""
    actor = principal_of(request) or {}
    if not actor.get("is_backup_owner"):
        raise deny(actor, request, "Hanya akun kunci cadangan yang dapat membuat tautan pemulihan akun kunci.")
    with db() as conn:
        owner = conn.execute("SELECT * FROM users WHERE is_owner=1 AND is_active=1").fetchone()
        if not owner:
            raise HTTPException(status_code=404, detail="Akun kunci tidak ditemukan.")
        token = create_password_token(conn, owner["id"], "reset", actor.get("username", ""), hours=2)
        link = activation_url(request, token)
        write_audit(conn, actor, "owner_recovery_link", {"owner": owner["username"]}, "user", owner["id"])
        notify_users(conn, [owner["id"]], "Tautan pemulihan akun kunci dibuat",
                     f"{actor.get('display_name') or actor.get('username')} (akun kunci cadangan) membuat tautan reset password untuk akun Anda. Bila tidak diminta, segera ganti password.",
                     "settings:account", "security", email=True)
    return {"ok": True, "owner": owner["username"], "activation_url": link, "expires_hours": 2}


@router.get("/api/v1/auth/setup-status")
def auth_setup_status():
    """Publik: apakah dashboard menunggu akun Relation Officer utama (belum ada Relation Officer aktif)."""
    with db() as conn:
        has_users = bool(conn.execute("SELECT COUNT(*) FROM users").fetchone()[0])
        required = _active_relation_officer_count(conn) == 0
    return {"setup_required": required, "setup_code_required": required and bool(OWNER_SETUP_CODE), "has_users": has_users,
            "smtp_enabled": smtp_enabled(), "registrable_roles": [{"value": k, "label": ROLE_LABELS[k]} for k in REGISTRABLE_ROLES]}
