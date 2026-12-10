"""Manajemen pengguna (akun kunci): buat/ubah/hapus akun, peran tambahan, matriks hak akses."""
from __future__ import annotations

import json
import re
from typing import Any

from fastapi import HTTPException

from app.core import dbcompat as dbapi
from app.core.database import utc_now
from app.domains.auth.service import ACCESS_MENUS, MENU_LABELS, ROLE_LABELS, ROLE_RELATION_OFFICER, load_role_access, write_audit


def _clean_username(value: Any) -> str:
    username = str(value or "").strip().lower()
    if not re.fullmatch(r"[a-z0-9][a-z0-9._-]{2,39}", username):
        raise HTTPException(status_code=400, detail="Username 3–40 karakter: huruf kecil, angka, titik, strip, atau garis bawah.")
    return username


def _clean_role(value: Any) -> str:
    role = str(value or "").strip()
    if role not in ROLE_LABELS:
        raise HTTPException(status_code=400, detail="Peran tidak dikenal. Pilih salah satu peran yang tersedia.")
    return role


def _clean_display_name(value: Any, fallback: str = "") -> str:
    name = re.sub(r"\s+", " ", str(value or "").strip()) or fallback
    if not name or len(name) > 80:
        raise HTTPException(status_code=400, detail="Nama tampilan wajib diisi (maksimal 80 karakter).")
    return name


def _clean_site_scope(conn: dbapi.Connection, value: Any) -> list[str]:
    from app.domains.projects.module_store import normalize_site  # impor tertunda (hindari impor melingkar)
    if value in (None, ""):
        return []
    if not isinstance(value, list) or len(value) > 100:
        raise HTTPException(status_code=400, detail="Batas site harus berupa daftar nama site.")
    out = []
    for v in value:
        name = normalize_site(v)
        if not name:
            continue
        row = conn.execute("SELECT name FROM employee_sites WHERE normalized_name=?", (name.casefold(),)).fetchone()
        if not row:
            raise HTTPException(status_code=400, detail=f"Folder site \"{name}\" tidak ditemukan.")
        if row["name"] not in out:
            out.append(row["name"])
    return out


def _apply_role_access(conn: dbapi.Connection, matrix: dict[str, dict[str, str]], actor: dict[str, Any], note: str = "") -> list[str]:
    before = load_role_access(conn)
    conn.execute("INSERT INTO app_meta(key,value,updated_at) VALUES('role_access',?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at",
                 (json.dumps(matrix), utc_now()))
    changes = [f"{ROLE_LABELS.get(r, r)} · {MENU_LABELS.get(m, m)}: {before.get(r, {}).get(m, 'none')}→{matrix[r][m]}"
               for r in matrix for m in ACCESS_MENUS if before.get(r, {}).get(m, "none") != matrix[r][m]]
    write_audit(conn, actor, "role_access_changed", "; ".join(changes) + (f" ({note})" if note else "") or "tanpa perubahan", "role_access", "matrix")
    return changes


def _active_relation_officers(conn: dbapi.Connection, excluding: str = "") -> int:
    return conn.execute("SELECT COUNT(*) FROM users WHERE role=? AND is_active=1 AND id<>?", (ROLE_RELATION_OFFICER, excluding)).fetchone()[0]
