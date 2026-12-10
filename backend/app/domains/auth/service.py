"""Identitas & akses: hash password, sesi login, peran, matriks hak akses per menu/site, log audit, dependency `auth`."""
from __future__ import annotations

import hashlib
import hmac
import json
import logging
import os
import re
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any
from zoneinfo import ZoneInfo

from fastapi import Header, HTTPException, Request

from app.core import dbcompat as dbapi
from app.core.config import DATA_DIR
from app.core.database import db, utc_now

# ============================================================================
# V31 → V54 — Akun pengguna, sesi login, hak akses per peran/pengguna/site, log aktivitas
# ============================================================================
ROLE_RELATION_OFFICER = "relation_officer"
BUILTIN_ROLE_LABELS = {
    "relation_officer": "Relation Officer",
    "personalia": "Personalia",
    "recruitment": "Recruitment",
    "bpjs": "Tim BPJS",
}
# V54: peran tambahan dibuat akun kunci dan disimpan di tabel roles. Dict ini diperbarui dari database.
ROLE_LABELS: dict[str, str] = dict(BUILTIN_ROLE_LABELS)
# V56: menu Dokumentasi Shelter disembunyikan dari dashboard (backend & penerimaan pesan extension tetap berjalan).
ANY_USER_ENDPOINTS = {"alerts_center", "auth_me", "auth_logout", "auth_change_password", "update_my_profile", "list_my_sessions",
                      "revoke_my_session", "revoke_other_sessions", "list_my_logins", "totp_setup", "totp_enable",
                      "totp_disable", "regenerate_recovery_codes", "list_notifications", "mark_notifications_read",
                      "cancel_change_request", "download_export_request", "owner_recovery_link"}
# V58: Chrome Extension & Dokumentasi Shelter dihapus — tidak ada lagi token integrasi atau endpoint tanpa login.

# V47 → V54 — Hak akses per menu dengan level: none / view / edit.
#   bpjs      : menu BPJS terpisah dari Master Data (V54)
#   audit     : Log Aktivitas terpisah dari Pengguna (V54); edit = boleh ekspor & arsip
#   sensitive : view = boleh membuka data penting (NIK, HP, rekening, BPJS, alamat, tgl lahir);
#               edit = juga boleh ekspor data penting tanpa disamarkan
#   blacklist : view = boleh mengajukan Blacklist; edit = menetapkan/mencabut & memutuskan antrean Blacklist
ACCESS_MENUS = ["overview", "employees", "bpjs", "pkwt", "pkhl", "salaryModule", "jntModule", "export_template",
                "approvals", "users", "audit", "sensitive", "blacklist"]
ACCESS_LEVELS = ("none", "view", "edit")
MENU_LABELS = {"overview": "Ringkasan", "employees": "Master Data Karyawan", "bpjs": "Nomor BPJS", "pkwt": "PKWT", "pkhl": "PKHL",
               "salaryModule": "Gateway", "jntModule": "SCM PROJECT", "export_template": "Template Ekspor",
               "approvals": "Persetujuan", "users": "Pengguna & Hak Akses", "audit": "Log Aktivitas",
               "sensitive": "Data penting", "blacklist": "Blacklist"}
_NONE = {m: "none" for m in ACCESS_MENUS}
DEFAULT_ROLE_ACCESS = {
    "relation_officer": {m: "edit" for m in ACCESS_MENUS},
    "personalia": {**_NONE, "employees": "edit", "bpjs": "view", "sensitive": "view", "blacklist": "view"},
    "recruitment": {**_NONE, "employees": "edit", "bpjs": "view", "sensitive": "view", "blacklist": "view"},
    "bpjs": {**_NONE, "employees": "view", "bpjs": "edit", "sensitive": "view"},
}
MODULE_MENU = {"absensi": "salaryModule", "jnt": "jntModule"}
# Endpoint → (menu, level minimum). Endpoint yang tidak terdaftar hanya untuk akun kunci (aman secara bawaan).
ENDPOINT_ACCESS: dict[str, tuple[Any, str]] = {
    # Master Data Karyawan
    "list_employee_sites": ("employees", "view"), "list_employees": ("employees", "view"), "get_employee": ("employees", "view"),
    "employee_history": ("employees", "view"), "employee_import_template": ("employees", "view"),
    "find_duplicate_employees": ("employees", "view"), "list_sync_conflicts": ("employees", "view"),
    "create_employee_site": ("employees", "edit"), "rename_employee_site": ("employees", "edit"), "delete_employee_site": ("employees", "edit"),
    "create_employee": ("employees", "edit"), "update_employee": ("employees", "edit"), "bulk_move_employee_site": ("employees", "edit"),
    "import_employees": ("employees", "edit"), "merge_employees": ("employees", "edit"), "update_sync_conflict": ("employees", "edit"),
    "sync_module_employees_from_store": ("employees", "edit"),
    "list_employee_reviews": (("employees", "blacklist", "approvals"), "view"), "decide_employee_review": ("blacklist", "edit"),
    # Penanda pengecekan & data tanpa karyawan: menu ditentukan dari scope di dalam endpoint.
    "set_employee_check_flag": (("employees", "bpjs", "pkwt", "pkhl"), "edit"),
    "dismiss_import_orphan": (("bpjs", "pkwt", "pkhl"), "edit"), "update_import_orphan": (("bpjs", "pkwt", "pkhl"), "edit"),
    # BPJS (V54: menu sendiri)
    "list_bpjs_overview": ("bpjs", "view"), "check_bpjs": ("bpjs", "view"), "bpjs_reminders": ("bpjs", "view"),
    "import_bpjs_kpj": ("bpjs", "edit"), "set_bpjs_number": ("bpjs", "edit"), "set_bpjs_status": ("bpjs", "edit"),
    # PKWT (karyawan Reguler)
    "list_pkwt_documents": ("pkwt", "view"), "check_pkwt": ("pkwt", "view"), "pkwt_alerts": ("pkwt", "view"),
    "list_pkwt_contracts": ("pkwt", "view"), "download_pkwt_contract": ("pkwt", "view"),
    "import_pkwt_links": ("pkwt", "edit"), "set_pkwt_link": ("pkwt", "edit"), "add_pkwt_contract": ("pkwt", "edit"),
    "update_pkwt_contract": ("pkwt", "edit"), "delete_pkwt_contract": ("pkwt", "edit"), "restore_pkwt_contract": ("pkwt", "edit"),
    # PKHL (karyawan PHL) — V54: satu aturan untuk form Master Data dan halaman PKHL
    "list_pkhl_overview": ("pkhl", "view"), "check_pkhl": ("pkhl", "view"), "pkhl_alerts": ("pkhl", "view"),
    "list_pkhl_documents": (("employees", "pkhl"), "view"), "download_pkhl_document": (("employees", "pkhl"), "view"),
    "import_pkhl_links": ("pkhl", "edit"), "set_pkhl_link": ("pkhl", "edit"), "upload_pkhl_document": ("pkhl", "edit"),
    "soft_delete_pkhl_document": ("pkhl", "edit"), "restore_pkhl_document": ("pkhl", "edit"),
    # V55: baca masa berlaku dari dokumen (PDF / tautan)
    "read_contract_document": (("pkwt", "pkhl"), "edit"),
    "autofill_pkwt_dates": ("pkwt", "edit"), "autofill_pkhl_dates": ("pkhl", "edit"),
    "dedupe_pkwt": ("pkwt", "edit"), "dedupe_pkhl": ("pkhl", "edit"), "read_stored_document": (("pkwt", "pkhl"), "edit"),
    "update_pkhl_document": ("pkhl", "edit"),
    # Data penting & ekspor
    "reveal_employee_sensitive": ("sensitive", "view"),
    "export_rows": (("employees", "bpjs", "pkwt", "pkhl"), "view"),
    # Ringkasan
    "dashboard_summary": ("overview", "view"), "export_summary_xlsx": ("overview", "view"),
    # V53: ekspor Excel seluruh absensi proyek dalam 1 GW (modul Absensi, Salary & Invoice)
    "export_gw_attendance": ("salaryModule", "view"),
    "post_module_summary": (("salaryModule", "jntModule"), "view"),
    "log_module_pull": (("salaryModule", "jntModule"), "edit"),
    "log_module_archive_edit": (("salaryModule", "jntModule"), "edit"),
    # Modul (menu ditentukan dari parameter {module})
    "get_module_documents": ("@module", "view"), "get_module_document": ("@module", "view"),
    "put_module_document": ("@module", "edit"), "delete_module_document": ("@module", "edit"),
    "sync_module_employees": (("salaryModule", "jntModule"), "edit"),
    "claude_ai_status": (("salaryModule", "jntModule"), "view"),
    "claude_ai_complete": (("salaryModule", "jntModule"), "edit"),
    # Persetujuan (V54: level Edit benar-benar dipakai untuk memutuskan)
    "list_account_requests": ("approvals", "view"), "list_approvals": ("approvals", "view"),
    "get_approval_settings": ("approvals", "view"),
    "approve_account_request": ("approvals", "edit"), "reject_account_request": ("approvals", "edit"),
    "decide_change_request": ("approvals", "edit"),
    # Pengguna & Hak Akses, Log Aktivitas
    "list_users": ("users", "view"), "get_role_access": ("users", "view"), "list_roles": ("users", "view"),
    "list_audit_log": ("audit", "view"), "verify_audit_log": ("audit", "view"), "list_audit_archives": ("audit", "view"),
    "export_audit_log": ("audit", "edit"), "download_audit_archive": ("audit", "edit"),
}
# Urusan akun hanya oleh akun kunci (keputusan V47).
OWNER_ONLY_ENDPOINTS = {"create_user", "update_user", "reset_user_password", "transfer_owner", "delete_user",
                        "put_role_access", "create_role", "update_role", "delete_role", "set_backup_owner",
                        "put_approval_settings", "archive_audit_log"}
SESSION_HOURS = max(1, int(os.getenv("SESSION_HOURS", "12")))
# V54: sesi berakhir bila tidak ada aktivitas selama SESSION_IDLE_MINUTES (0 = nonaktif).
SESSION_IDLE_MINUTES = max(0, int(os.getenv("SESSION_IDLE_MINUTES", "60")))
PASSWORD_ITERATIONS = 240_000
LOCK_AFTER_FAILURES = 5
LOCK_MINUTES = 15
# V54: pembatasan percobaan login gagal per alamat IP (semua username).
LOGIN_IP_MAX_FAILURES = max(1, int(os.getenv("LOGIN_IP_MAX_FAILURES", "20")))
LOGIN_IP_WINDOW_MINUTES = max(1, int(os.getenv("LOGIN_IP_WINDOW_MINUTES", "15")))
TRUST_PROXY = os.getenv("TRUST_PROXY", "false").lower() == "true"
ACTIVATION_HOURS = max(1, int(os.getenv("ACTIVATION_HOURS", "24")))
PUBLIC_BASE_URL = os.getenv("PUBLIC_BASE_URL", "").strip().rstrip("/")
AUDIT_RETENTION_DAYS = max(0, int(os.getenv("AUDIT_RETENTION_DAYS", "730")))
AUDIT_ARCHIVE_DIR = DATA_DIR / "audit-archive"
# V33: tidak ada akun bawaan. Pendaftar pertama menjadi Relation Officer utama (akun kunci).
OWNER_SETUP_CODE = os.getenv("OWNER_SETUP_CODE", "").strip()
SMTP_HOST = os.getenv("SMTP_HOST", "").strip()
SMTP_PORT = int(os.getenv("SMTP_PORT", "587") or 587)
SMTP_USER = os.getenv("SMTP_USER", "").strip()
SMTP_PASSWORD = os.getenv("SMTP_PASSWORD", "")
SMTP_FROM = os.getenv("SMTP_FROM", "").strip() or SMTP_USER
SMTP_TLS = os.getenv("SMTP_TLS", "starttls").strip().lower()  # starttls | ssl | none



def hash_password(password: str) -> str:
    salt = os.urandom(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, PASSWORD_ITERATIONS)
    return f"pbkdf2_sha256${PASSWORD_ITERATIONS}${salt.hex()}${digest.hex()}"


def verify_password(password: str, stored: str) -> bool:
    try:
        algo, iterations, salt_hex, digest_hex = stored.split("$")
        if algo != "pbkdf2_sha256":
            return False
        digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), bytes.fromhex(salt_hex), int(iterations))
        return hmac.compare_digest(digest.hex(), digest_hex)
    except (ValueError, TypeError):
        return False


def unusable_password_hash() -> str:
    """Hash acak yang tidak diketahui siapa pun (akun menunggu aktivasi / password direset)."""
    return hash_password(secrets.token_urlsafe(32))


def generate_password(length: int = 12) -> str:
    alphabet = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    while True:
        value = "".join(secrets.choice(alphabet) for _ in range(length))
        if re.search(r"[A-Za-z]", value) and re.search(r"\d", value):
            return value


def password_problem(password: str, username: str = "") -> str | None:
    if len(password) < 8:
        return "Password minimal 8 karakter."
    if len(password) > 128:
        return "Password maksimal 128 karakter."
    if not re.search(r"[A-Za-z]", password) or not re.search(r"\d", password):
        return "Password harus berisi huruf dan angka."
    if username and username.casefold() in password.casefold():
        return "Password tidak boleh memuat username."
    return None


def _token_hash(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _wib_tz():
    try:
        return ZoneInfo("Asia/Jakarta")
    except Exception:  # mis. Windows tanpa paket tzdata; WIB tetap UTC+7 tanpa musim panas
        return timezone(timedelta(hours=7))


def _wib_clock(value: datetime) -> str:
    return value.astimezone(_wib_tz()).strftime("%H:%M WIB")


def _wib_today() -> str:
    return datetime.now(_wib_tz()).strftime("%Y-%m-%d")


def _json_list(value: Any) -> list:
    try:
        data = json.loads(value) if isinstance(value, str) and value else value
    except (TypeError, ValueError):
        return []
    return data if isinstance(data, list) else []


def _json_dict(value: Any) -> dict:
    try:
        data = json.loads(value) if isinstance(value, str) and value else value
    except (TypeError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def client_ip(request: Any) -> str:
    """Alamat IP klien. X-Forwarded-For hanya dipercaya bila TRUST_PROXY=true (mis. di belakang Caddy)."""
    try:
        if TRUST_PROXY:
            fwd = str(request.headers.get("x-forwarded-for") or "").split(",")[0].strip()
            if fwd:
                return fwd[:64]
        return str(getattr(getattr(request, "client", None), "host", "") or "")[:64]
    except Exception:
        return ""


def request_ua(request: Any) -> str:
    try:
        return str(request.headers.get("user-agent") or "")[:200]
    except Exception:
        return ""


def public_user(row: dbapi.Row | dict) -> dict[str, Any]:
    row = dict(row)
    locked_until = row.get("locked_until") or ""
    return {
        "id": row["id"], "username": row["username"], "display_name": row["display_name"],
        "role": row["role"], "role_label": ROLE_LABELS.get(row["role"], row["role"]),
        "is_active": bool(row["is_active"]), "must_change_password": bool(row["must_change_password"]),
        "last_login_at": row.get("last_login_at") or None,
        "password_changed_at": row.get("password_changed_at") or None,
        "is_owner": bool(row.get("is_owner") or 0),
        "is_backup_owner": bool(row.get("is_backup_owner") or 0),
        "locked": bool(locked_until and locked_until > utc_now()),
        "created_at": row.get("created_at"),
        "is_hidden": bool(row.get("is_hidden") or 0),
        "email": row.get("email") or "",
        "totp_enabled": bool(row.get("totp_enabled") or 0),
        "access_override": _json_dict(row.get("access_override")),
        "site_scope": _json_list(row.get("site_scope")),
        "pending_activation": bool(row.get("pending_activation") or 0),
    }


def refresh_roles(conn: dbapi.Connection) -> None:
    try:
        rows = conn.execute("SELECT key, label FROM roles ORDER BY is_builtin DESC, created_at").fetchall()
    except dbapi.OperationalError:
        return
    fresh = dict(BUILTIN_ROLE_LABELS)
    for r in rows:
        fresh[r["key"]] = r["label"]
    ROLE_LABELS.clear(); ROLE_LABELS.update(fresh)


def _clean_access_matrix(raw: Any) -> dict[str, dict[str, str]]:
    out: dict[str, dict[str, str]] = {}
    for role in ROLE_LABELS:
        base = dict(DEFAULT_ROLE_ACCESS.get(role, _NONE))
        given = (raw or {}).get(role) if isinstance(raw, dict) else None
        if isinstance(given, dict):
            for m in ACCESS_MENUS:
                if given.get(m) in ACCESS_LEVELS:
                    base[m] = given[m]
            # Matriks lama (≤V53) belum mengenal menu "audit": dulu Log Aktivitas ikut menu "users".
            if "audit" not in given and given.get("users") in ACCESS_LEVELS:
                base["audit"] = given["users"]
        out[role] = base
    return out


def _clean_override(raw: Any) -> dict[str, str]:
    if not isinstance(raw, dict):
        return {}
    return {m: raw[m] for m in ACCESS_MENUS if raw.get(m) in ACCESS_LEVELS}


def load_role_access(conn: dbapi.Connection | None = None) -> dict[str, dict[str, str]]:
    def _read(c: dbapi.Connection) -> dict[str, dict[str, str]]:
        refresh_roles(c)
        row = c.execute("SELECT value FROM app_meta WHERE key='role_access'").fetchone()
        try:
            return _clean_access_matrix(json.loads(row["value"]) if row else None)
        except (ValueError, TypeError):
            return _clean_access_matrix(None)
    if conn is not None:
        return _read(conn)
    with db() as c:
        return _read(c)


def role_permissions(role: str, is_owner: bool = False, matrix: dict[str, dict[str, str]] | None = None,
                     override: dict[str, str] | None = None) -> dict[str, Any]:
    access = dict((matrix or load_role_access()).get(role) or _NONE)
    for m, level in _clean_override(override or {}).items():  # V54: akses khusus per pengguna
        access[m] = level
    if is_owner:  # akun kunci selalu akses penuh dan tidak bisa terkunci keluar
        access = {m: "edit" for m in ACCESS_MENUS}
    menus = [m for m in ACCESS_MENUS if access.get(m) in ("view", "edit")] + ["settings"]
    return {"menus": menus, "access": access, "is_owner": bool(is_owner),
            "full_access": all(access.get(m) == "edit" for m in ACCESS_MENUS)}


def actor_access(actor: dict[str, Any] | None) -> dict[str, str]:
    """Level akses akun yang sedang login per menu. Token integrasi/anonim tidak punya akses menu."""
    actor = actor or {}
    if actor.get("kind") != "user":
        return dict(_NONE)
    return role_permissions(actor.get("role") or "", bool(actor.get("is_owner")), override=actor.get("override"))["access"]


_RANK = {"none": 0, "view": 1, "edit": 2}


def has_access(actor: dict[str, Any] | None, menus: Any, need: str = "view") -> bool:
    access = actor_access(actor)
    menus = (menus,) if isinstance(menus, str) else tuple(menus)
    return any(_RANK.get(access.get(m, "none"), 0) >= _RANK[need] for m in menus)


def require_access(actor: dict[str, Any] | None, menus: Any, need: str = "view", message: str = "") -> None:
    if not has_access(actor, menus, need):
        menus_t = (menus,) if isinstance(menus, str) else tuple(menus)
        label = " / ".join(MENU_LABELS.get(m, m) for m in menus_t)
        raise HTTPException(status_code=403, detail=message or f"Akun Anda tidak memiliki akses {'Edit' if need == 'edit' else 'Lihat'} untuk {label}.")


# ---------- V54: batas site per pengguna ----------
def actor_sites(actor: dict[str, Any] | None) -> list[str] | None:
    """Daftar site (huruf kecil) yang boleh dilihat akun; None = semua site."""
    actor = actor or {}
    if actor.get("kind") != "user" or actor.get("is_owner"):
        return None
    sites = [str(s).strip().casefold() for s in (actor.get("sites") or []) if str(s).strip()]
    return sites or None


def site_scope_clause(actor: dict[str, Any] | None, col: str = "e.site_name") -> tuple[str, list[Any]]:
    sites = actor_sites(actor)
    if sites is None:
        return "", []
    return f"LOWER(TRIM(COALESCE({col},''))) IN ({','.join('?' * len(sites))})", list(sites)


def site_allowed(actor: dict[str, Any] | None, site_name: Any) -> bool:
    sites = actor_sites(actor)
    return sites is None or str(site_name or "").strip().casefold() in sites


def require_employee_scope(actor: dict[str, Any] | None, row: Any) -> None:
    if row is None or not site_allowed(actor, row["site_name"]):
        raise HTTPException(status_code=404, detail="Karyawan tidak ditemukan.")


def init_auth_db() -> None:
    with db() as conn:
        conn.execute("""CREATE TABLE IF NOT EXISTS users (
            id TEXT PRIMARY KEY,
            username TEXT NOT NULL UNIQUE,
            display_name TEXT NOT NULL,
            role TEXT NOT NULL,
            password_hash TEXT NOT NULL,
            is_active INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN (0,1)),
            must_change_password INTEGER NOT NULL DEFAULT 1 CHECK(must_change_password IN (0,1)),
            failed_attempts INTEGER NOT NULL DEFAULT 0,
            locked_until TEXT NOT NULL DEFAULT '',
            last_login_at TEXT NOT NULL DEFAULT '',
            password_changed_at TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )""")
        conn.execute("""CREATE TABLE IF NOT EXISTS user_sessions (
            token_hash TEXT PRIMARY KEY,
            user_id TEXT NOT NULL,
            created_at TEXT NOT NULL,
            expires_at TEXT NOT NULL,
            last_seen_at TEXT NOT NULL,
            user_agent TEXT NOT NULL DEFAULT '',
            FOREIGN KEY(user_id) REFERENCES users(id)
        )""")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_sessions_user ON user_sessions(user_id)")
        conn.execute("""CREATE TABLE IF NOT EXISTS audit_log (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            at TEXT NOT NULL,
            user_id TEXT NOT NULL DEFAULT '',
            username TEXT NOT NULL DEFAULT '',
            role TEXT NOT NULL DEFAULT '',
            action TEXT NOT NULL,
            detail TEXT NOT NULL DEFAULT ''
        )""")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_audit_at ON audit_log(at)")
        conn.execute("""CREATE TABLE IF NOT EXISTS account_requests (
            id TEXT PRIMARY KEY,
            username TEXT NOT NULL,
            display_name TEXT NOT NULL,
            requested_role TEXT NOT NULL,
            password_hash TEXT NOT NULL,
            note TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
            created_at TEXT NOT NULL,
            decided_at TEXT NOT NULL DEFAULT '',
            decided_by TEXT NOT NULL DEFAULT '',
            decision_note TEXT NOT NULL DEFAULT '',
            approved_role TEXT NOT NULL DEFAULT '',
            client_ip TEXT NOT NULL DEFAULT ''
        )""")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_account_requests_status ON account_requests(status, created_at)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_account_requests_username ON account_requests(username)")
        conn.execute("CREATE TABLE IF NOT EXISTS app_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL)")
        cols = {r[1] for r in conn.execute("PRAGMA table_info(users)").fetchall()}
        if "is_owner" not in cols:
            conn.execute("ALTER TABLE users ADD COLUMN is_owner INTEGER NOT NULL DEFAULT 0")
        if "is_hidden" not in cols:  # V47: akun yang dihapus dengan mode "sembunyikan"
            conn.execute("ALTER TABLE users ADD COLUMN is_hidden INTEGER NOT NULL DEFAULT 0")
        # V54: email pemulihan, verifikasi dua langkah, akses khusus, batas site, akun kunci cadangan, aktivasi.
        for column, ddl in (("email", "TEXT NOT NULL DEFAULT ''"), ("totp_secret", "TEXT NOT NULL DEFAULT ''"),
                            ("totp_enabled", "INTEGER NOT NULL DEFAULT 0"), ("totp_last_step", "INTEGER NOT NULL DEFAULT 0"),
                            ("recovery_codes", "TEXT NOT NULL DEFAULT '[]'"), ("access_override", "TEXT NOT NULL DEFAULT '{}'"),
                            ("site_scope", "TEXT NOT NULL DEFAULT '[]'"), ("is_backup_owner", "INTEGER NOT NULL DEFAULT 0"),
                            ("pending_activation", "INTEGER NOT NULL DEFAULT 0")):
            if column not in cols:
                conn.execute(f"ALTER TABLE users ADD COLUMN {column} {ddl}")
        scols = {r[1] for r in conn.execute("PRAGMA table_info(user_sessions)").fetchall()}
        if "ip" not in scols:
            conn.execute("ALTER TABLE user_sessions ADD COLUMN ip TEXT NOT NULL DEFAULT ''")
        rcols = {r[1] for r in conn.execute("PRAGMA table_info(account_requests)").fetchall()}
        if "email" not in rcols:
            conn.execute("ALTER TABLE account_requests ADD COLUMN email TEXT NOT NULL DEFAULT ''")
        conn.execute("""CREATE TABLE IF NOT EXISTS roles (
            key TEXT PRIMARY KEY, label TEXT NOT NULL, is_builtin INTEGER NOT NULL DEFAULT 0,
            description TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL)""")
        for key, label in BUILTIN_ROLE_LABELS.items():
            conn.execute("INSERT OR IGNORE INTO roles(key,label,is_builtin,created_at) VALUES(?,?,1,?)", (key, label, utc_now()))
        conn.execute("""CREATE TABLE IF NOT EXISTS password_tokens (
            token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, purpose TEXT NOT NULL,
            created_at TEXT NOT NULL, expires_at TEXT NOT NULL, used_at TEXT NOT NULL DEFAULT '', created_by TEXT NOT NULL DEFAULT '')""")
        conn.execute("""CREATE TABLE IF NOT EXISTS notifications (
            id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, kind TEXT NOT NULL DEFAULT '',
            title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', link TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL, read_at TEXT NOT NULL DEFAULT '')""")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, read_at, id)")
        conn.execute("""CREATE TABLE IF NOT EXISTS change_requests (
            id TEXT PRIMARY KEY, kind TEXT NOT NULL, target_id TEXT NOT NULL DEFAULT '', target_label TEXT NOT NULL DEFAULT '',
            summary TEXT NOT NULL DEFAULT '', payload_json TEXT NOT NULL DEFAULT '{}', status TEXT NOT NULL DEFAULT 'pending',
            requested_by TEXT NOT NULL DEFAULT '', requested_by_id TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL,
            decided_at TEXT NOT NULL DEFAULT '', decided_by TEXT NOT NULL DEFAULT '', decision_note TEXT NOT NULL DEFAULT '',
            result_json TEXT NOT NULL DEFAULT '{}', downloads INTEGER NOT NULL DEFAULT 0)""")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_change_requests_status ON change_requests(status, created_at)")
        # V54: kolom terstruktur + rantai hash di log aktivitas.
        acols = {r[1] for r in conn.execute("PRAGMA table_info(audit_log)").fetchall()}
        for column in ("ip", "user_agent", "entity_type", "entity_id", "prev_hash", "row_hash"):
            if column not in acols:
                conn.execute(f"ALTER TABLE audit_log ADD COLUMN {column} TEXT NOT NULL DEFAULT ''")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_audit_action ON audit_log(action, at)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_log(entity_type, entity_id)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_audit_user ON audit_log(username, at)")
        _backfill_audit_chain(conn)
        _install_audit_guards(conn)
        refresh_roles(conn)
        enforce_owner_is_relation_officer(conn)
        has_active_ro = _active_relation_officer_count(conn) > 0
    if not has_active_ro:
        logging.getLogger("shelter").warning(
            "Belum ada akun Relation Officer aktif. Buka dashboard dan buat akun Relation Officer utama (akun kunci)%s, "
            "atau jalankan: python jadikan_akun_kunci.py <username>",
            " — wajib memasukkan OWNER_SETUP_CODE" if OWNER_SETUP_CODE else "")


def _install_audit_guards(conn: dbapi.Connection) -> None:
    """V61 (PostgreSQL): log aktivitas tidak boleh diubah (baris ber-hash) dan tidak boleh dihapus kecuali saat pengarsipan."""
    conn.execute("""CREATE OR REPLACE FUNCTION audit_log_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
        BEGIN
            IF TG_OP = 'UPDATE' THEN
                IF OLD.row_hash <> '' THEN
                    RAISE EXCEPTION 'Log aktivitas tidak boleh diubah.' USING ERRCODE = 'integrity_constraint_violation';
                END IF;
                RETURN NEW;
            END IF;
            IF COALESCE((SELECT value FROM app_meta WHERE key='audit_archiving'),'0') <> '1' THEN
                RAISE EXCEPTION 'Log aktivitas tidak boleh dihapus.' USING ERRCODE = 'integrity_constraint_violation';
            END IF;
            RETURN OLD;
        END $fn$""")
    conn.execute("CREATE OR REPLACE TRIGGER audit_log_no_update BEFORE UPDATE ON audit_log FOR EACH ROW EXECUTE FUNCTION audit_log_guard()")
    conn.execute("CREATE OR REPLACE TRIGGER audit_log_no_delete BEFORE DELETE ON audit_log FOR EACH ROW EXECUTE FUNCTION audit_log_guard()")


AUDIT_CHAIN_LOCK = 7_310_100  # kunci penasihat: penulisan log berurutan agar rantai hash tidak bercabang


def _audit_hash(prev: str, row: dict[str, Any]) -> str:
    parts = [prev, str(row["id"]), row["at"], row["user_id"], row["username"], row["role"], row["action"],
             row["detail"], row.get("ip") or "", row.get("entity_type") or "", row.get("entity_id") or ""]
    return hashlib.sha256("\x1f".join(parts).encode("utf-8")).hexdigest()


def _backfill_audit_chain(conn: dbapi.Connection) -> None:
    """Lengkapi rantai hash untuk baris log lama (sebelum V54) satu kali, sebelum pemicu pelindung dipasang."""
    rows = conn.execute("SELECT * FROM audit_log WHERE row_hash='' ORDER BY id").fetchall()
    if not rows:
        return
    prev_row = conn.execute("SELECT row_hash FROM audit_log WHERE row_hash<>'' AND id<? ORDER BY id DESC LIMIT 1", (rows[0]["id"],)).fetchone()
    prev = prev_row["row_hash"] if prev_row else (conn.execute("SELECT value FROM app_meta WHERE key='audit_chain_anchor'").fetchone() or {"value": ""})["value"]
    conn.execute("DROP TRIGGER IF EXISTS audit_log_no_update ON audit_log")
    for r in rows:
        h = _audit_hash(prev, dict(r))
        conn.execute("UPDATE audit_log SET prev_hash=?, row_hash=? WHERE id=?", (prev, h, r["id"]))
        prev = h


def _active_relation_officer_count(conn: dbapi.Connection) -> int:
    return conn.execute("SELECT COUNT(*) FROM users WHERE role=? AND is_active=1", (ROLE_RELATION_OFFICER,)).fetchone()[0]


def enforce_owner_is_relation_officer(conn: dbapi.Connection) -> None:
    """V34: akun kunci wajib Relation Officer aktif, dan hanya ada satu."""
    now = utc_now()
    for bad in conn.execute("SELECT id, username, role, is_active FROM users WHERE is_owner=1 AND (role<>? OR is_active<>1)",
                            (ROLE_RELATION_OFFICER,)).fetchall():
        conn.execute("UPDATE users SET is_owner=0, updated_at=? WHERE id=?", (now, bad["id"]))
        reason = "bukan Relation Officer" if bad["role"] != ROLE_RELATION_OFFICER else "akun nonaktif"
        write_audit(conn, {"username": bad["username"], "role": bad["role"]}, "owner_revoked", f"status akun kunci dicabut: {reason}")
    owners = conn.execute("SELECT id FROM users WHERE is_owner=1 ORDER BY created_at, id").fetchall()
    for extra in owners[1:]:  # hanya satu akun kunci
        conn.execute("UPDATE users SET is_owner=0, updated_at=? WHERE id=?", (now, extra["id"]))
    if not owners:
        first = conn.execute("SELECT id, username FROM users WHERE role=? AND is_active=1 ORDER BY created_at, id LIMIT 1",
                             (ROLE_RELATION_OFFICER,)).fetchone()
        if first:
            conn.execute("UPDATE users SET is_owner=1, is_backup_owner=0, updated_at=? WHERE id=?", (now, first["id"]))
            write_audit(conn, {"username": first["username"], "role": ROLE_RELATION_OFFICER}, "owner_assigned",
                        "akun kunci ditetapkan otomatis (Relation Officer aktif paling awal)")
    # Akun kunci cadangan wajib Relation Officer aktif dan bukan akun kunci.
    conn.execute("UPDATE users SET is_backup_owner=0 WHERE is_backup_owner=1 AND (is_owner=1 OR role<>? OR is_active<>1)", (ROLE_RELATION_OFFICER,))


def write_audit(conn: dbapi.Connection, principal: dict[str, Any] | None, action: str, detail: Any = "",
                entity_type: str = "", entity_id: str = "") -> None:
    """Catat satu aktivitas di transaksi yang sama dengan perubahan datanya (gagal tulis log = perubahan dibatalkan).

    V54: IP, perangkat, jenis & ID data, serta rantai hash (row_hash = sha256(prev_hash + isi baris)).
    """
    principal = principal or {}
    text = detail if isinstance(detail, str) else json.dumps(detail, ensure_ascii=False, default=str)
    at = utc_now()
    vals = {"at": at, "user_id": principal.get("id", "") or "", "username": principal.get("username", "") or "",
            "role": principal.get("role", "") or "", "action": action, "detail": text[:4000],
            "ip": str(principal.get("ip") or "")[:64], "user_agent": str(principal.get("ua") or "")[:200],
            "entity_type": str(entity_type or "")[:40], "entity_id": str(entity_id or "")[:80]}
    # V61: kunci penasihat sampai transaksi selesai → penulisan log berurutan, baris sebelumnya sudah final; rantai tidak bercabang.
    dbapi.xact_lock(conn, AUDIT_CHAIN_LOCK)
    cur = conn.execute("""INSERT INTO audit_log(at,user_id,username,role,action,detail,ip,user_agent,entity_type,entity_id,prev_hash,row_hash)
        VALUES(?,?,?,?,?,?,?,?,?,?,'','') RETURNING id""", tuple(vals.values()))
    new_id = cur.lastrowid
    prev_row = conn.execute("SELECT row_hash FROM audit_log WHERE id<? ORDER BY id DESC LIMIT 1", (new_id,)).fetchone()
    if prev_row:
        prev = prev_row["row_hash"]
    else:
        anchor = conn.execute("SELECT value FROM app_meta WHERE key='audit_chain_anchor'").fetchone()
        prev = anchor["value"] if anchor else ""
    conn.execute("UPDATE audit_log SET prev_hash=?, row_hash=? WHERE id=?", (prev, _audit_hash(prev, {**vals, "id": new_id}), new_id))


def principal_of(request: Any) -> dict[str, Any] | None:
    return getattr(getattr(request, "state", None), "principal", None)


def _resolve_principal(authorization: str | None, request: Any = None) -> dict[str, Any] | None:
    if not authorization:
        return None
    scheme, _, token = str(authorization).partition(" ")
    token = token.strip()
    if scheme.lower() != "bearer" or not token:
        raise HTTPException(status_code=401, detail="Format otorisasi tidak valid. Silakan login kembali.")
    ip, ua = client_ip(request), request_ua(request)
    now = utc_now()
    idle_reason = ""
    with db() as conn:
        row = conn.execute("""SELECT s.token_hash, s.expires_at, s.last_seen_at, u.* FROM user_sessions s
            JOIN users u ON u.id=s.user_id WHERE s.token_hash=?""", (_token_hash(token),)).fetchone()
        invalid = not row or row["expires_at"] <= now or not row["is_active"]
        if not invalid and SESSION_IDLE_MINUTES and row["last_seen_at"] < (_now() - timedelta(minutes=SESSION_IDLE_MINUTES)).isoformat():
            invalid, idle_reason = True, f"tidak ada aktivitas selama {SESSION_IDLE_MINUTES} menit"
        if invalid and row:
            conn.execute("DELETE FROM user_sessions WHERE token_hash=?", (row["token_hash"],))
            if idle_reason:
                write_audit(conn, {"id": row["id"], "username": row["username"], "role": row["role"], "ip": ip, "ua": ua},
                            "session_expired_idle", idle_reason)
        if not invalid and row["last_seen_at"] < (_now() - timedelta(minutes=1)).isoformat():
            conn.execute("UPDATE user_sessions SET last_seen_at=? WHERE token_hash=?", (now, row["token_hash"]))
    if invalid:
        raise HTTPException(status_code=401, detail="Sesi berakhir" + (f" karena {idle_reason}" if idle_reason else " atau tidak valid") + ". Silakan login kembali.")
    return {"kind": "user", "id": row["id"], "username": row["username"], "display_name": row["display_name"],
            "role": row["role"], "must_change_password": bool(row["must_change_password"]), "token_hash": row["token_hash"],
            "is_owner": bool(row["is_owner"]), "is_backup_owner": bool(row["is_backup_owner"]),
            "override": _json_dict(row["access_override"]), "sites": _json_list(row["site_scope"]), "ip": ip, "ua": ua}


def check_permission(principal: dict[str, Any], endpoint_name: str, path_params: dict[str, Any] | None = None) -> None:
    kind = principal.get("kind")
    if kind != "user":
        raise HTTPException(status_code=401, detail="Silakan login terlebih dahulu.")
    if principal.get("must_change_password") and endpoint_name not in ANY_USER_ENDPOINTS:
        raise HTTPException(status_code=403, detail="Ganti password sementara Anda terlebih dahulu.")
    if endpoint_name in ANY_USER_ENDPOINTS:
        return
    if endpoint_name in OWNER_ONLY_ENDPOINTS:
        if principal.get("is_owner"):
            return
        raise HTTPException(status_code=403, detail="Hanya akun kunci yang dapat mengelola akun pengguna dan hak akses.")
    rule = ENDPOINT_ACCESS.get(endpoint_name)
    role = principal.get("role")
    if rule is None:
        # Endpoint yang belum dipetakan hanya untuk akun kunci — aman secara bawaan.
        if principal.get("is_owner"):
            return
        raise HTTPException(status_code=403, detail="Akses ditolak.")
    menus, need = rule
    if menus == "@module":
        menus = MODULE_MENU.get(str((path_params or {}).get("module", "")), "")
    menus = (menus,) if isinstance(menus, str) else tuple(menus)
    menus = tuple(m for m in menus if m)
    if menus and has_access(principal, menus, need):
        return
    label = ROLE_LABELS.get(role, role or "Pengguna")
    access = actor_access(principal)
    if any(access.get(m) == "view" for m in menus):
        raise HTTPException(status_code=403, detail=f"Akun {label} hanya dapat melihat menu ini, tidak dapat mengubah data.")
    raise HTTPException(status_code=403, detail=f"Akses ditolak. Akun {label} tidak memiliki akses ke menu ini.")


def _log_denied(principal: dict[str, Any], endpoint_name: str, request: Request, detail: str) -> None:
    """V54: setiap akses yang ditolak (403) tercatat; dicatat di koneksi terpisah karena permintaannya sendiri gagal."""
    try:
        with db() as conn:
            write_audit(conn, principal, "access_denied",
                        {"endpoint": endpoint_name, "method": request.method, "path": str(request.url.path)[:200], "reason": str(detail)[:200]})
    except Exception:
        logging.getLogger("shelter").exception("Gagal mencatat akses ditolak")


def auth(request: Request, authorization: str | None = Header(default=None)) -> dict[str, Any]:
    """Dependency semua endpoint terlindungi: wajib login akun (sesi)."""
    endpoint = request.scope.get("endpoint")
    name = getattr(endpoint, "__name__", "")
    principal = _resolve_principal(authorization, request)
    if principal is None:
        raise HTTPException(status_code=401, detail="Silakan login terlebih dahulu.")
    try:
        check_permission(principal, name, dict(request.path_params or {}))
    except HTTPException as exc:
        if exc.status_code == 403:
            _log_denied(principal, name, request, exc.detail)
        raise
    request.state.principal = principal
    return principal


def deny(actor: dict[str, Any] | None, request: Any, detail: str, status_code: int = 403) -> HTTPException:
    """Buat HTTPException 403 untuk pemeriksaan di dalam endpoint, sekaligus mencatatnya di log."""
    if status_code == 403 and actor is not None and request is not None:
        endpoint = getattr(request, "scope", {}).get("endpoint")
        _log_denied(actor, getattr(endpoint, "__name__", ""), request, detail)
    return HTTPException(status_code=status_code, detail=detail)
