"""Endpoint HTTP domain employees. Logika ada di modul service domain ini."""
from __future__ import annotations

import json
import re
import uuid
from datetime import datetime
from io import BytesIO
from typing import Any

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import JSONResponse, Response
from starlette.concurrency import run_in_threadpool

from app.core import dbcompat as dbapi
from app.core.database import db, utc_now
from app.core.files import normalize_identity, safe_filename
from app.domains.approvals.service import _payload_response, submit_change_request
from app.domains.auth.service import (
    _json_dict,
    _json_list,
    actor_sites,
    auth,
    deny,
    has_access,
    principal_of,
    require_access,
    require_employee_scope,
    site_allowed,
    site_scope_clause,
    write_audit,
)
from app.domains.bpjs.service import _employee_in_scope, _is_true, _read_upload
from app.domains.documents.common import (
    SCOPE_MENU,
    UNASSIGNED_SITE,
    _pkhl_public,
    _pkwt_public,
    _search_clause,
    pkhl_info_map,
    pkwt_info_map,
)
from app.domains.employees.bulk_import import EMPLOYEE_IMPORT_COLUMNS, _employees_import_core
from app.domains.employees.profile import (
    BANK_FIELDS,
    EMPLOYEE_PROFILE_FIELDS,
    SENSITIVE_EMPLOYEE_FIELDS,
    _require_unscoped,
    clean_employee_profile,
    mask_employee,
    mask_field,
)
from app.domains.employees.records import record_history
from app.domains.employees.service import _apply_employee_changes, _drop_masked, _try_enable_nik_index
from app.domains.exports.service import mask_value
from app.domains.jobs.service import start_job
from app.domains.projects import store as project_store
from app.domains.projects.module_store import (
    DEFAULT_EMPLOYEE_SITES,
    EMPLOYEE_STATUSES,
    apply_employee_sync,
    canonical_site,
    find_blacklisted,
    normalize_site,
    queue_blacklist_review,
)

router = APIRouter()

@router.get("/api/v1/shelter/employee-sites", dependencies=[Depends(auth)])
def list_employee_sites(request: Request = None):
    actor = principal_of(request) or {}
    scope_sql, scope_params = site_scope_clause(actor, "e.site_name")
    with db() as conn:
        # Never lose a folder for a site already assigned to an employee by an older build.
        for assigned_row in conn.execute("SELECT DISTINCT site_name FROM employees WHERE TRIM(site_name)<>''").fetchall():
            original = str(assigned_row["site_name"] or "")
            canonical = canonical_site(conn, original)
            if canonical and canonical != original:
                conn.execute("UPDATE employees SET site_name=? WHERE site_name=?", (canonical, original))
        stats = """COUNT(e.id) AS employee_count,
            COALESCE(SUM(CASE WHEN e.is_active=1 THEN 1 ELSE 0 END),0) AS active_count,
            COALESCE(SUM(CASE WHEN e.is_active=1 AND e.employment_type='Reguler' THEN 1 ELSE 0 END),0) AS reguler_active,
            COALESCE(SUM(CASE WHEN e.is_active=1 AND e.employment_type='PHL' THEN 1 ELSE 0 END),0) AS phl_active"""
        rows = conn.execute(f"""SELECT s.name, {stats}
            FROM employee_sites s LEFT JOIN employees e ON e.site_name=s.name
            GROUP BY s.id, s.name ORDER BY s.name COLLATE NOCASE""").fetchall()
        unassigned = conn.execute(f"SELECT {stats} FROM employees e WHERE TRIM(e.site_name)=''").fetchone()
        overall = conn.execute(f"SELECT {stats} FROM employees e" + (f" WHERE {scope_sql}" if scope_sql else ""), scope_params).fetchone()
    defaults = {x.casefold() for x in DEFAULT_EMPLOYEE_SITES}
    items = [{**dict(row), "is_default": row["name"].casefold() in defaults} for row in rows if site_allowed(actor, row["name"])]
    scoped = actor_sites(actor) is not None
    return {"items": items, "unassigned": dict(unassigned) if not scoped else {"employee_count": 0, "active_count": 0, "reguler_active": 0, "phl_active": 0},
            "overall": dict(overall), "site_scope": [i["name"] for i in items] if scoped else None}


@router.patch("/api/v1/shelter/employee-sites/{site_name}", dependencies=[Depends(auth)])
def rename_employee_site(site_name: str, payload: dict[str, Any], request: Request = None):
    """Ganti nama folder site; seluruh karyawan di folder itu ikut berpindah ke nama baru."""
    actor = principal_of(request) or {}
    _require_unscoped(actor, request)
    new_name = normalize_site(payload.get("name"))
    if not new_name:
        raise HTTPException(status_code=400, detail="Nama folder baru wajib diisi (maksimal 120 karakter).")
    old_normalized = normalize_site(site_name).casefold()
    if old_normalized in {x.casefold() for x in DEFAULT_EMPLOYEE_SITES}:
        raise HTTPException(status_code=400, detail="Folder site bawaan tidak dapat diganti nama.")
    with db() as conn:
        row = conn.execute("SELECT id, name FROM employee_sites WHERE normalized_name=?", (old_normalized,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Folder site tidak ditemukan.")
        clash = conn.execute("SELECT name FROM employee_sites WHERE normalized_name=? AND id<>?", (new_name.casefold(), row["id"])).fetchone()
        if clash:
            raise HTTPException(status_code=409, detail=f"Folder \"{clash['name']}\" sudah ada.")
        conn.execute("UPDATE employee_sites SET name=?, normalized_name=? WHERE id=?", (new_name, new_name.casefold(), row["id"]))
        moved = conn.execute("UPDATE employees SET site_name=?, updated_at=? WHERE site_name=?", (new_name, utc_now(), row["name"])).rowcount
        # Batas site pengguna ikut berganti nama.
        for u in conn.execute("SELECT id, site_scope FROM users WHERE site_scope LIKE ?", (f"%{row['name']}%",)).fetchall():
            sites = [new_name if s == row["name"] else s for s in _json_list(u["site_scope"])]
            conn.execute("UPDATE users SET site_scope=? WHERE id=?", (json.dumps(sites), u["id"]))
        write_audit(conn, actor, "site_renamed", {"from": row["name"], "to": new_name, "employees_moved": moved}, "site", new_name)
    return {"ok": True, "old_name": row["name"], "name": new_name, "employees_moved": moved}


@router.delete("/api/v1/shelter/employee-sites/{site_name}", dependencies=[Depends(auth)])
def delete_employee_site(site_name: str, request: Request = None):
    """Hapus folder site yang kosong."""
    actor = principal_of(request) or {}
    _require_unscoped(actor, request)
    normalized = normalize_site(site_name).casefold()
    if normalized in {x.casefold() for x in DEFAULT_EMPLOYEE_SITES}:
        raise HTTPException(status_code=400, detail="Folder site bawaan tidak dapat dihapus.")
    with db() as conn:
        row = conn.execute("SELECT id, name FROM employee_sites WHERE normalized_name=?", (normalized,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Folder site tidak ditemukan.")
        used = conn.execute("SELECT COUNT(*) FROM employees WHERE site_name=?", (row["name"],)).fetchone()[0]
        if used:
            raise HTTPException(status_code=409, detail=f"Folder masih berisi {used} karyawan (termasuk nonaktif). Pindahkan karyawan terlebih dahulu.")
        conn.execute("DELETE FROM employee_sites WHERE id=?", (row["id"],))
        write_audit(conn, actor, "site_deleted", {"site": row["name"]}, "site", row["name"])
    return {"ok": True, "deleted": row["name"]}


@router.post("/api/v1/shelter/employee-sites", dependencies=[Depends(auth)])
def create_employee_site(payload: dict[str, Any], request: Request = None):
    actor = principal_of(request) or {}
    _require_unscoped(actor, request)
    name = normalize_site(payload.get("name"))
    if not name:
        raise HTTPException(status_code=400, detail="Nama folder site wajib diisi dan maksimal 120 karakter.")
    try:
        with db() as conn:
            conn.execute("INSERT INTO employee_sites(name, normalized_name, created_at) VALUES(?,?,?)", (name, name.casefold(), utc_now()))
            write_audit(conn, actor, "site_created", {"site": name}, "site", name)
    except dbapi.IntegrityError:
        raise HTTPException(status_code=409, detail="Folder site dengan nama tersebut sudah ada.")
    return {"ok": True, "name": name, "employee_count": 0}


@router.get("/api/v1/shelter/employees/{employee_id}", dependencies=[Depends(auth)])
def get_employee(employee_id: str, reveal: bool = False, context: str = "", request: Request = None):
    """Data satu karyawan. Data penting disamarkan; reveal=1 membuka nilai lengkap (izin 'Data penting', tercatat di log)."""
    actor = principal_of(request) or {}
    with db() as conn:
        row = conn.execute("SELECT * FROM employees WHERE id=?", (employee_id,)).fetchone()
        require_employee_scope(actor, row)
        item = dict(row)
        if reveal:
            if not has_access(actor, "sensitive", "view"):
                raise deny(actor, request, "Akun Anda tidak memiliki izin membuka data penting (NIK, HP, rekening, BPJS).")
            write_audit(conn, actor, "sensitive_revealed", {"employees": 1, "employee": row["employee_name"], "context": context[:20] or "detail"},
                        "employee", employee_id)
        item["pkwt"] = _pkwt_public(pkwt_info_map(conn).get(employee_id))
        item["pkhl"] = _pkhl_public(pkhl_info_map(conn).get(employee_id))
        item["history_count"] = conn.execute("SELECT COUNT(*) FROM employee_history WHERE employee_id=?", (employee_id,)).fetchone()[0]
    if not reveal:
        mask_employee(item)
    item["masked"] = not reveal
    item["can_reveal"] = has_access(actor, "sensitive", "view")
    return item


@router.get("/api/v1/shelter/employees/{employee_id}/history", dependencies=[Depends(auth)])
def employee_history(employee_id: str, reveal: bool = False, request: Request = None):
    """Riwayat perubahan satu karyawan (siapa, kapan, kolom apa, nilai sebelum → sesudah). Nilai data penting disamarkan kecuali reveal=1."""
    actor = principal_of(request) or {}
    with db() as conn:
        row = conn.execute("SELECT * FROM employees WHERE id=?", (employee_id,)).fetchone()
        require_employee_scope(actor, row)
        if reveal:
            if not has_access(actor, "sensitive", "view"):
                raise deny(actor, request, "Akun Anda tidak memiliki izin membuka data penting.")
            write_audit(conn, actor, "sensitive_revealed", {"employees": 1, "employee": row["employee_name"], "context": "riwayat"}, "employee", employee_id)
        rows = conn.execute("SELECT * FROM employee_history WHERE employee_id=? ORDER BY id DESC LIMIT 500", (employee_id,)).fetchall()
    items = []
    sensitive = set(SENSITIVE_EMPLOYEE_FIELDS) | {"bank_account_number"}
    for r in rows:
        changes = _json_dict(r["changes_json"])
        if not reveal:
            changes = {k: ([mask_field(k, v[0]), mask_field(k, v[1])] if k in sensitive and isinstance(v, list) and len(v) == 2 else v)
                       for k, v in changes.items()}
        items.append({"id": r["id"], "at": r["at"], "username": r["username"], "action": r["action"], "changes": changes, "note": r["note"]})
    return {"items": items, "employee_name": row["employee_name"]}


@router.post("/api/v1/shelter/employees/bulk-site", dependencies=[Depends(auth)])
def bulk_move_employee_site(payload: dict[str, Any], request: Request = None):
    """Pindahkan beberapa karyawan sekaligus ke satu folder site ("" = belum ditempatkan)."""
    ids = payload.get("ids")
    if not isinstance(ids, list) or not ids or len(ids) > 2000 or not all(isinstance(x, str) and 0 < len(x) <= 64 for x in ids):
        raise HTTPException(status_code=400, detail="Pilih 1 sampai 2.000 karyawan.")
    actor = principal_of(request) or {}
    with db() as conn:
        target = canonical_site(conn, payload.get("site_name"))
        if not site_allowed(actor, target):
            raise deny(actor, request, "Folder tujuan di luar site yang boleh Anda kelola.")
        moved = 0
        marks = ",".join("?" for _ in ids)
        for r in conn.execute(f"SELECT id, site_name FROM employees WHERE id IN ({marks})", ids).fetchall():
            if not site_allowed(actor, r["site_name"]) or r["site_name"] == target:
                continue
            conn.execute("UPDATE employees SET site_name=?, updated_at=? WHERE id=?", (target, utc_now(), r["id"]))
            record_history(conn, r["id"], actor, "site_moved", {"site_name": [r["site_name"], target]})
            moved += 1
        write_audit(conn, actor, "employees_moved", {"site": target, "moved": moved, "ids": ids[:50]})
    return {"ok": True, "site_name": target, "moved": moved}


@router.patch("/api/v1/shelter/employees/{employee_id}/check-flag", dependencies=[Depends(auth)])
def set_employee_check_flag(employee_id: str, payload: dict[str, Any], request: Request = None):
    """Tandai / bersihkan "perlu pengecekan" untuk halaman BPJS, PKWT, atau PKHL."""
    scope = str(payload.get("scope") or "")
    if scope not in {"bpjs", "pkwt", "pkhl"}:
        raise HTTPException(status_code=400, detail="scope harus bpjs, pkwt, atau pkhl.")
    flag = payload.get("flag")
    if not isinstance(flag, bool):
        raise HTTPException(status_code=400, detail="flag harus true/false.")
    note = str(payload.get("note") or "").strip()[:300]
    actor = principal_of(request) or {}
    if not has_access(actor, SCOPE_MENU[scope], "edit"):
        raise deny(actor, request, "Akun Anda tidak memiliki akses Edit untuk menu ini.")
    with db() as conn:
        _employee_in_scope(conn, actor, employee_id)
        stamp = utc_now() if flag else ""
        conn.execute(f"UPDATE employees SET {scope}_check=?, {scope}_check_note=?, {scope}_check_at=? WHERE id=?",
                     (1 if flag else 0, note if flag else "", stamp, employee_id))
        write_audit(conn, actor, f"{scope}_check_flag", {"employee_id": employee_id, "flag": flag}, "employee", employee_id)
    return {"ok": True, "id": employee_id, "scope": scope, "flag": flag, "note": note if flag else "", "checked_at": stamp}


@router.get("/api/v1/shelter/employees", dependencies=[Depends(auth)])
def list_employees(q: str | None = None, active: str | None = "true", mask: bool = True,
                   status: str | None = None, employment_type: str | None = None,
                   attendance_month: str | None = None, site: str | None = None, request: Request = None):
    """Daftar karyawan. V54: data penting SELALU disamarkan oleh server (parameter mask diabaikan, kompatibel klien lama)."""
    actor = principal_of(request) or {}
    clauses, params = [], []
    if status in EMPLOYEE_STATUSES:
        clauses.append("e.employment_status=?"); params.append(status)
    elif status != "all" and active in {"true", "false"}:
        clauses.append("e.is_active=?"); params.append(1 if active == "true" else 0)
    if employment_type in {"Reguler", "PHL", "Belum ditentukan"}:
        clauses.append("e.employment_type=?"); params.append(employment_type)
    if site == UNASSIGNED_SITE:
        clauses.append("TRIM(COALESCE(e.site_name,''))=''")
    elif site:
        clauses.append("e.site_name=? COLLATE NOCASE"); params.append(site.strip())
    if q:
        c, p = _search_clause(q)
        clauses.append(c); params.extend(p)
    sc, sp = site_scope_clause(actor)
    if sc:
        clauses.append(sc); params.extend(sp)
    where = (" WHERE " + " AND ".join(clauses)) if clauses else ""
    with db() as conn:
        rows = conn.execute(f"""SELECT * FROM employees e{where} ORDER BY
            CASE e.employment_status WHEN 'aktif' THEN 0 WHEN 'resign' THEN 1 ELSE 2 END,
            CASE e.employment_type WHEN 'Reguler' THEN 0 WHEN 'PHL' THEN 1 ELSE 2 END,
            e.employee_name COLLATE NOCASE, e.company_name COLLATE NOCASE""", params).fetchall()
        pkhl = pkhl_info_map(conn)
        pkwt = pkwt_info_map(conn)
        pending_reviews = conn.execute("SELECT COUNT(*) FROM employee_reviews WHERE status='pending'").fetchone()[0]
        if attendance_month == "auto":
            # Bawaan kolom Masuk: bulan terakhir yang punya absensi (awal bulan baru tidak langsung jadi 0 semua).
            _latest = project_store.attendance_info(conn, None)["latest_month"]
            attendance_month = _latest or datetime.now().strftime("%Y-%m")
        in_counts = project_store.attendance_counts_by_employee(conn, attendance_month)
        att_info = project_store.attendance_info(conn, attendance_month)
        open_conflicts = conn.execute("SELECT COUNT(*) FROM sync_conflicts WHERE status='open'").fetchone()[0]
        dup_nik = conn.execute("SELECT COUNT(*) FROM (SELECT nik FROM employees WHERE nik<>'' GROUP BY nik HAVING COUNT(*)>1)").fetchone()[0]
    items = [dict(row) for row in rows]
    for item in items:
        item["attendance_in_count"] = in_counts.get(item["id"], 0)
        item["pkhl"] = _pkhl_public(pkhl.get(item["id"]))
        item["pkwt"] = _pkwt_public(pkwt.get(item["id"]))
        item["employment_status_label"] = EMPLOYEE_STATUSES.get(item.get("employment_status") or "aktif", "Aktif")
        mask_employee(item)
    # Nama yang belum terhubung hanya ditampilkan untuk akun tanpa batasan site (nama dari site lain tidak bocor).
    sc_all, _ = site_scope_clause(actor)
    unlinked = att_info["unlinked"]
    if sc_all:
        unlinked = []
    return {"items": items, "pending_reviews": pending_reviews, "open_sync_conflicts": open_conflicts, "duplicate_nik_groups": dup_nik,
            "can_reveal": has_access(actor, "sensitive", "view"),
            "attendance": {"month": attendance_month or "", "latest_month": att_info["latest_month"],
                           "rows_enabled": att_info["rows_enabled"], "unlinked_count": len(unlinked), "unlinked": unlinked[:30]}}


@router.post("/api/v1/shelter/employees", dependencies=[Depends(auth)])
def create_employee(payload: dict[str, Any], request: Request = None):
    actor = principal_of(request) or {}
    payload = _drop_masked(payload)
    name = re.sub(r"\s+", " ", str(payload.get("employee_name") or "").strip())
    company = str(payload.get("company_name") or "").strip()
    employment_type = str(payload.get("employment_type") or "Reguler").strip()
    if not name or len(name) > 120 or len(company) > 120:
        raise HTTPException(status_code=400, detail="Nama karyawan wajib diisi; nama dan perusahaan maksimal 120 karakter.")
    if employment_type not in {"Reguler", "PHL", "Belum ditentukan"}:
        raise HTTPException(status_code=400, detail="Posisi harus Reguler, PHL, atau Belum ditentukan.")
    profile = clean_employee_profile(payload)
    if profile.get("bpjs_number") and not has_access(actor, "bpjs", "edit"):
        raise deny(actor, request, "Nomor BPJS hanya dapat diisi akun dengan akses Edit menu BPJS. Kosongkan kolom Nomor BPJS.")
    now = utc_now(); employee_id = str(uuid.uuid4())
    with db() as conn:
        profile["site_name"] = canonical_site(conn, profile["site_name"])
        if actor_sites(actor) is not None and not site_allowed(actor, profile["site_name"]):
            raise deny(actor, request, "Pilih folder site yang boleh Anda kelola.")
        black = find_blacklisted(conn, name, profile.get("nik", ""))
        if black:
            queue_blacklist_review(conn, black, "input manual", {**payload, "employee_name": name, "company_name": company}, actor.get("username", ""))
            write_audit(conn, actor, "employee_blacklist_held", {"employee": name, "matched": black["employee_name"]}, "employee", black["id"])
            return JSONResponse(status_code=202, content={"ok": False, "held": True,
                "detail": f"{black['employee_name']} berstatus BLACKLIST ({black['status_note'] or 'tanpa keterangan'}). Data tidak disimpan dan dikirim ke admin untuk persetujuan."})
        if profile.get("nik"):
            dup = conn.execute("SELECT employee_name FROM employees WHERE nik=?", (profile["nik"],)).fetchone()
            if dup:
                raise HTTPException(status_code=409, detail=f"NIK tersebut sudah terdaftar atas nama {dup['employee_name']}.")
        if profile.get("bpjs_number") and conn.execute("SELECT 1 FROM employees WHERE bpjs_number=?", (profile["bpjs_number"],)).fetchone():
            raise HTTPException(status_code=409, detail="Nomor KPJ tersebut sudah dipakai karyawan lain.")
        same = conn.execute("SELECT employee_name, nik FROM employees WHERE normalized_name=? AND normalized_company=?",
                            (normalize_identity(name), normalize_identity(company))).fetchall()
        # V54: nama sama boleh (orang berbeda). Bila NIK tidak bisa membedakan, minta konfirmasi agar tidak membuat data ganda.
        if same and payload.get("confirm_same_name") is not True and (not profile.get("nik") or any(not s["nik"] for s in same)):
            return JSONResponse(status_code=409, content={"code": "same_name", "detail":
                f"Sudah ada {len(same)} karyawan bernama {name} di perusahaan yang sama. Jika ini orang yang berbeda, isi NIK atau konfirmasi untuk tetap menyimpan."})
        columns = ",".join(EMPLOYEE_PROFILE_FIELDS)
        placeholders = ",".join(["?"] * len(EMPLOYEE_PROFILE_FIELDS))
        try:
            conn.execute(f"INSERT INTO employees (id,employee_name,company_name,normalized_name,normalized_company,employment_type,is_active,created_at,updated_at,{columns}) VALUES (?,?,?,?,?,?,1,?,?,{placeholders})",
                         (employee_id, name, company, normalize_identity(name), normalize_identity(company), employment_type, now, now,
                          *[profile[k] for k in EMPLOYEE_PROFILE_FIELDS]))
        except dbapi.IntegrityError:
            raise HTTPException(status_code=409, detail="NIK tersebut sudah terdaftar.")
        if profile.get("bpjs_number"):
            conn.execute("UPDATE employees SET bpjs_status='aktif', bpjs_status_at=? WHERE id=?", (now, employee_id))
        record_history(conn, employee_id, actor, "created", {k: ["", v] for k, v in {"employee_name": name, "company_name": company,
                       "employment_type": employment_type, **profile}.items() if v}, "Input manual")
        write_audit(conn, actor, "employee_created", {"employee": name, "company": company, "site": profile.get("site_name", "")}, "employee", employee_id)
    return {"ok": True, "id": employee_id, "employee_name": name, "company_name": company, "employment_type": employment_type,
            **mask_employee(dict(profile)), "is_active": True}


@router.patch("/api/v1/shelter/employees/{employee_id}", dependencies=[Depends(auth)])
def update_employee(employee_id: str, payload: dict[str, Any], request: Request = None):
    """Ubah data karyawan.

    V54:
      - NIK ganda ditolak.
      - Mengganti NIK atau rekening yang SUDAH terisi, serta menetapkan/mencabut Blacklist, membutuhkan persetujuan
        orang kedua (bila diaktifkan); perubahan lain langsung tersimpan.
      - Nomor BPJS hanya bisa diubah akun dengan akses Edit menu BPJS.
      - Mengubah posisi saat masih ada PKWT/PKHL wajib dikonfirmasi (confirm_type_change=true).
    """
    allowed = {"employee_name", "company_name", "employment_type", "is_active", "employment_status", "status_note",
               "confirm_type_change", *EMPLOYEE_PROFILE_FIELDS}
    if not payload or set(payload) - allowed:
        raise HTTPException(status_code=400, detail="Field perubahan tidak valid.")
    actor = principal_of(request) or {}
    payload = _drop_masked(payload)
    with db() as conn:
        row = _employee_in_scope(conn, actor, employee_id)
        name = re.sub(r"\s+", " ", str(payload.get("employee_name", row["employee_name"]) or "").strip())
        company = str(payload.get("company_name", row["company_name"]) or "").strip()
        employment_type = str(payload.get("employment_type", row["employment_type"]) or "").strip()
        status = row["employment_status"] or "aktif"
        if "employment_status" in payload:
            status = str(payload.get("employment_status") or "")
        elif "is_active" in payload:  # kompatibel klien lama: nonaktif = resign
            if not isinstance(payload["is_active"], bool):
                raise HTTPException(status_code=400, detail="is_active harus true/false.")
            status = "aktif" if payload["is_active"] else ("resign" if status == "aktif" else status)
        if status not in EMPLOYEE_STATUSES:
            raise HTTPException(status_code=400, detail="Status harus aktif, resign, atau blacklist.")
        note = str(payload.get("status_note", row["status_note"] if status == row["employment_status"] else "") or "").strip()[:300]
        if not name or len(name) > 120 or len(company) > 120:
            raise HTTPException(status_code=400, detail="Data karyawan tidak valid.")
        if employment_type not in {"Reguler", "PHL", "Belum ditentukan"}:
            raise HTTPException(status_code=400, detail="Posisi harus Reguler, PHL, atau Belum ditentukan.")
        profile = clean_employee_profile(payload, row)
        profile["site_name"] = canonical_site(conn, profile["site_name"])
        if profile["site_name"] != row["site_name"] and not site_allowed(actor, profile["site_name"]):
            raise deny(actor, request, "Folder tujuan di luar site yang boleh Anda kelola.")
        if profile["bpjs_number"] != (row["bpjs_number"] or ""):
            if not has_access(actor, "bpjs", "edit"):
                raise deny(actor, request, "Nomor BPJS hanya dapat diubah akun dengan akses Edit menu BPJS.")
            if profile["bpjs_number"] and conn.execute("SELECT 1 FROM employees WHERE bpjs_number=? AND id<>?", (profile["bpjs_number"], employee_id)).fetchone():
                raise HTTPException(status_code=409, detail="Nomor KPJ tersebut sudah dipakai karyawan lain.")
        if profile["nik"] and profile["nik"] != row["nik"]:
            dup = conn.execute("SELECT employee_name FROM employees WHERE nik=? AND id<>?", (profile["nik"], employee_id)).fetchone()
            if dup:
                raise HTTPException(status_code=409, detail=f"NIK tersebut sudah terdaftar atas nama {dup['employee_name']}. Gunakan fitur Gabungkan bila ini orang yang sama.")
        # Posisi berubah sementara masih ada dokumen kontrak jenis lama.
        if employment_type != row["employment_type"] and payload.get("confirm_type_change") is not True:
            has_pkwt = row["employment_type"] == "Reguler" and conn.execute("SELECT 1 FROM pkwt_contracts WHERE employee_id=? AND is_deleted=0", (employee_id,)).fetchone()
            has_pkhl = row["employment_type"] == "PHL" and conn.execute("SELECT 1 FROM pkhl_documents WHERE employee_id=? AND is_deleted=0", (employee_id,)).fetchone()
            if has_pkwt or has_pkhl:
                doc = "PKWT" if has_pkwt else "PKHL"
                return JSONResponse(status_code=409, content={"code": "type_change_docs", "detail":
                    f"{row['employee_name']} masih punya dokumen {doc}. Jika posisi diubah ke {employment_type}, dokumen {doc} tetap tersimpan "
                    f"tetapi akan tampil sebagai 'dokumen tidak sesuai posisi' di halaman Pengecekan. Lanjutkan?"})
        direct = {"employee_name": name, "company_name": company, "employment_type": employment_type, **profile}
        sensitive: dict[str, Any] = {}
        if row["nik"] and profile["nik"] != row["nik"]:
            sensitive["nik"] = direct.pop("nik")
        if row["bank_account_number"] and any(profile[f] != (row[f] or "") for f in BANK_FIELDS):
            for f in BANK_FIELDS:
                sensitive[f] = direct.pop(f)
        status_change: dict[str, Any] = {}
        if status != row["employment_status"] and ("blacklist" in (status, row["employment_status"])):
            if status == "blacklist":
                require_access(actor, "blacklist", "view", "Akun Anda tidak dapat mengajukan status Blacklist.")
                if not note:
                    raise HTTPException(status_code=400, detail="Isi alasan blacklist.")
            else:
                require_access(actor, "blacklist", "edit", "Mencabut status Blacklist membutuhkan akses Edit Blacklist.")
            status_change = {"employment_status": status, "status_note": note}
        else:
            direct.update({"employment_status": status, "status_note": note})
        fresh = _apply_employee_changes(conn, actor, employee_id, direct)
        pending: list[dict[str, Any]] = []
        if sensitive:
            label = ", ".join({"nik": "NIK", "bank_name": "bank", "bank_account_number": "nomor rekening", "bank_account_holder": "pemilik rekening"}[k]
                              for k in sensitive if str(sensitive[k]) != str(row[k] or ""))
            req = submit_change_request(conn, actor, "employee_change", employee_id, row["employee_name"], f"Ganti {label}",
                                        {"employee_id": employee_id, "changes": sensitive,
                                         "before": {k: mask_field(k, row[k]) for k in sensitive}})
            if req.get("pending"):
                pending.append(req)
            else:
                fresh = conn.execute("SELECT * FROM employees WHERE id=?", (employee_id,)).fetchone()
        if status_change:
            what = "Tetapkan Blacklist" if status == "blacklist" else "Cabut Blacklist"
            req = submit_change_request(conn, actor, "blacklist_set", employee_id, row["employee_name"], f"{what}: {note or '-'}",
                                        {"employee_id": employee_id, **status_change})
            if req.get("pending"):
                pending.append(req)
            fresh = conn.execute("SELECT * FROM employees WHERE id=?", (employee_id,)).fetchone()
        fresh = dict(fresh)
    out = {"ok": True, "id": employee_id, **mask_employee({k: fresh[k] for k in ("employee_name", "company_name", "employment_type", *EMPLOYEE_PROFILE_FIELDS)}),
           "is_active": bool(fresh["is_active"]), "employment_status": fresh["employment_status"], "status_note": fresh["status_note"]}
    if pending:
        out["pending_approval"] = [{"id": p["id"], "kind": p["kind"], "summary": p["summary"]} for p in pending]
        out["message"] = "Sebagian perubahan menunggu persetujuan orang kedua: " + "; ".join(p["summary"] for p in pending)
    return out


@router.get("/api/v1/shelter/employees-duplicates", dependencies=[Depends(auth)])
def find_duplicate_employees(request: Request = None):
    """Kelompok kemungkinan data ganda: NIK sama, atau nama + tanggal lahir sama."""
    actor = principal_of(request) or {}
    groups = []
    with db() as conn:
        for g in conn.execute("SELECT nik, GROUP_CONCAT(id) ids FROM employees WHERE nik<>'' GROUP BY nik HAVING COUNT(*)>1").fetchall():
            groups.append({"reason": "NIK sama", "ids": g["ids"].split(",")})
        for g in conn.execute("""SELECT normalized_name, date_of_birth, GROUP_CONCAT(id) ids FROM employees WHERE date_of_birth<>''
                GROUP BY normalized_name, date_of_birth HAVING COUNT(*)>1""").fetchall():
            ids = g["ids"].split(",")
            if not any(set(ids) == set(x["ids"]) for x in groups):
                groups.append({"reason": "Nama & tanggal lahir sama", "ids": ids})
        out = []
        for g in groups:
            rows = [dict(r) for r in conn.execute(f"SELECT id, employee_name, nik, company_name, site_name, employment_type, employment_status, created_at, updated_at FROM employees WHERE id IN ({','.join('?' * len(g['ids']))})", g["ids"])]
            rows = [mask_employee(r) for r in rows if site_allowed(actor, r["site_name"])]
            if len(rows) > 1:
                out.append({"reason": g["reason"], "employees": rows})
        pending_index = bool(conn.execute("SELECT 1 FROM app_meta WHERE key='nik_unique_pending' AND value='1'").fetchone())
    return {"groups": out, "nik_unique_pending": pending_index}


@router.post("/api/v1/shelter/employees/merge", dependencies=[Depends(auth)])
def merge_employees(payload: dict[str, Any], request: Request = None):
    """Gabungkan dua data karyawan yang ternyata orang yang sama. Data 'keep' dipertahankan; kolom kosongnya diisi dari 'merge';
    dokumen PKWT/PKHL, antrean, dan riwayat dipindahkan; data 'merge' dihapus (salinannya tersimpan di riwayat)."""
    keep_id, merge_id = str(payload.get("keep_id") or ""), str(payload.get("merge_id") or "")
    if not keep_id or not merge_id or keep_id == merge_id:
        raise HTTPException(status_code=400, detail="Pilih dua karyawan berbeda untuk digabung.")
    actor = principal_of(request) or {}
    with db() as conn:
        keep = _employee_in_scope(conn, actor, keep_id)
        other = _employee_in_scope(conn, actor, merge_id)
        if keep["nik"] and other["nik"] and keep["nik"] != other["nik"]:
            raise HTTPException(status_code=409, detail="NIK kedua data berbeda — ini dua orang berbeda dan tidak dapat digabung.")
        if keep["employment_status"] == "blacklist" or other["employment_status"] == "blacklist":
            require_access(actor, "blacklist", "edit", "Menggabungkan data berstatus Blacklist membutuhkan akses Edit Blacklist.")
        fill = {}
        for f in ("nik", "phone_number", "address", "date_of_birth", "bank_name", "bank_account_number", "bank_account_holder",
                  "bpjs_number", "site_name", "join_date", "company_name"):
            if not keep[f] and other[f]:
                fill[f] = other[f]
        if keep["employment_type"] == "Belum ditentukan" and other["employment_type"] != "Belum ditentukan":
            fill["employment_type"] = other["employment_type"]
        snapshot = {k: other[k] for k in other.keys()}
        # Lepas NIK/BPJS data yang digabung lebih dulu agar indeks unik tidak bentrok.
        conn.execute("DELETE FROM employees WHERE id=?", (merge_id,))
        if fill:
            _apply_employee_changes(conn, actor, keep_id, fill, f"Digabung dari {other['employee_name']}", "merged_fill")
        moved = {}
        for table, col in (("pkhl_documents", "employee_id"), ("pkwt_contracts", "employee_id"), ("employee_reviews", "employee_id"),
                           ("employee_history", "employee_id")):
            moved[table] = conn.execute(f"UPDATE {table} SET {col}=? WHERE {col}=?", (keep_id, merge_id)).rowcount
        if conn.execute("SELECT 1 FROM pkwt_documents WHERE employee_id=?", (keep_id,)).fetchone():
            conn.execute("DELETE FROM pkwt_documents WHERE employee_id=?", (merge_id,))
        else:
            conn.execute("UPDATE pkwt_documents SET employee_id=? WHERE employee_id=?", (keep_id, merge_id))
        record_history(conn, keep_id, actor, "merged", {"digabung": [other["employee_name"], keep["employee_name"]]},
                       json.dumps({k: mask_field(k, v) if k in SENSITIVE_EMPLOYEE_FIELDS else v for k, v in snapshot.items()}, ensure_ascii=False, default=str)[:480])
        write_audit(conn, actor, "employees_merged", {"keep": keep["employee_name"], "merged": other["employee_name"], "filled": sorted(fill), "moved": moved},
                    "employee", keep_id)
        _try_enable_nik_index(conn)
    return {"ok": True, "keep_id": keep_id, "filled": sorted(fill), "moved": moved}


@router.get("/api/v1/shelter/employee-import-template.xlsx", dependencies=[Depends(auth)])
def employee_import_template():
    from openpyxl import Workbook
    from openpyxl.styles import Font, PatternFill
    wb = Workbook(); ws = wb.active; ws.title = "KARYAWAN"
    ws.append([h for _, h, _ in EMPLOYEE_IMPORT_COLUMNS])
    for c in ws[1]:
        c.font = Font(bold=True, color="FFFFFF"); c.fill = PatternFill("solid", fgColor="1F4E79")
    ws.append(["Contoh Nama", "3578000000000001", "shelter", "Reguler", "GW SEA", "081234567890", "Jl. Contoh 1", "1995-01-31", "2026-01-05",
               "BCA", "1234567890", "Contoh Nama", ""])
    for col in range(1, len(EMPLOYEE_IMPORT_COLUMNS) + 1):
        ws.cell(row=2, column=col).number_format = "@"
        ws.column_dimensions[ws.cell(row=1, column=col).column_letter].width = 20
    info = wb.create_sheet("PETUNJUK")
    for line in ["Isi sheet KARYAWAN mulai baris 2 (baris contoh boleh dihapus).",
                 "Nama wajib. NIK 16 digit. Posisi: Reguler / PHL / Belum ditentukan. Tanggal: YYYY-MM-DD atau DD/MM/YYYY.",
                 "Karyawan dicocokkan dengan NIK, lalu nama. Hanya kolom yang masih kosong di data pusat yang diisi; data lama tidak ditimpa.",
                 "Site yang belum ada akan dibuat sebagai folder baru. Karyawan Blacklist ditahan untuk persetujuan.",
                 "No BPJS hanya diproses bila akun Anda punya akses Edit menu BPJS.",
                 "Simpan sebagai teks (format @) agar NIK/rekening tidak berubah menjadi angka ilmiah."]:
        info.append([line])
    info.column_dimensions["A"].width = 120
    buf = BytesIO(); wb.save(buf)
    return Response(content=buf.getvalue(), media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={"Content-Disposition": 'attachment; filename="Template-Impor-Karyawan.xlsx"', "Cache-Control": "no-store"})


@router.post("/api/v1/shelter/employees/import", dependencies=[Depends(auth)])
async def import_employees(file: UploadFile = File(...), dry_run: str = Form(default="true"), as_job: str = Form(default="false"),
                           request: Request = None):
    """Impor massal karyawan dari Excel (sheet KARYAWAN). dry_run=true (bawaan) → pratinjau per baris; false → simpan (lewat persetujuan bila aktif).
    V59: as_job=true → berjalan sebagai job dengan progres X/N."""
    actor = principal_of(request) or {}
    raw = await file.read()
    _read_upload(raw, file.filename or "")
    filename = safe_filename(file.filename or "karyawan.xlsx")
    if _is_true(as_job):
        return start_job("employees_import", actor, lambda p: _employees_import_core(raw, filename, dry_run, actor, p))
    return _payload_response(await run_in_threadpool(_employees_import_core, raw, filename, dry_run, actor))


# ---------- Antrean karyawan Blacklist ----------
@router.get("/api/v1/shelter/employee-reviews", dependencies=[Depends(auth)])
def list_employee_reviews(status: str = "pending", limit: int = 200, request: Request = None):
    """Antrean persetujuan — karyawan Blacklist yang muncul kembali dari sinkron atau input baru."""
    actor = principal_of(request) or {}
    limit = max(1, min(limit, 500))
    with db() as conn:
        where = "" if status == "all" else "WHERE r.status=?"
        params = [] if status == "all" else [status if status in {"pending", "approved", "rejected"} else "pending"]
        rows = conn.execute(f"""SELECT r.*, e.employee_name, e.nik AS employee_nik, e.status_note, e.site_name
            FROM employee_reviews r LEFT JOIN employees e ON e.id=r.employee_id {where} ORDER BY r.created_at DESC LIMIT ?""", [*params, limit]).fetchall()
    items = []
    for r in rows:
        if not site_allowed(actor, r["site_name"]) and actor_sites(actor) is not None:
            continue
        d = dict(r)
        d["payload"] = _json_dict(d.pop("payload_json") or "{}")
        for k in ("nik", "bank_account_number", "bpjs_number", "phone_number", "address", "date_of_birth"):
            if d["payload"].get(k):
                d["payload"][k] = mask_field(k, d["payload"][k])
        d["employee_nik"] = mask_value(d.get("employee_nik"))
        items.append(d)
    return {"items": items, "can_decide": has_access(actor, "blacklist", "edit")}


@router.post("/api/v1/shelter/employee-reviews/{review_id}/decide", dependencies=[Depends(auth)])
def decide_employee_review(review_id: str, payload: dict[str, Any], request: Request = None):
    """decision:
       approve_once → data yang ditahan diterapkan SEKALI ini, status karyawan tetap Blacklist;
       lift (atau approve, kompatibel) → status Blacklist dicabut (Aktif) lalu data diterapkan;
       reject → data dibuang, tetap Blacklist."""
    actor = principal_of(request) or {}
    decision = str(payload.get("decision") or "")
    if decision == "approve":
        decision = "lift"
    note = str(payload.get("note") or "").strip()[:300]
    if decision not in {"approve_once", "lift", "reject"}:
        raise HTTPException(status_code=400, detail="Keputusan harus approve_once, lift, atau reject.")
    if decision in ("approve_once", "lift") and not note:
        raise HTTPException(status_code=400, detail="Isi alasan persetujuan.")
    with db() as conn:
        r = conn.execute("SELECT * FROM employee_reviews WHERE id=? AND status='pending'", (review_id,)).fetchone()
        if not r:
            raise HTTPException(status_code=404, detail="Permintaan tidak ditemukan atau sudah diputuskan.")
        if r["requested_by"] and r["requested_by"] == actor.get("username") and not actor.get("is_owner"):
            raise deny(actor, request, "Pengaju tidak dapat memutuskan antreannya sendiri.")
        emp = conn.execute("SELECT * FROM employees WHERE id=?", (r["employee_id"],)).fetchone()
        result: dict[str, Any] = {}
        if decision in ("approve_once", "lift") and emp:
            if decision == "lift":
                _apply_employee_changes(conn, actor, emp["id"], {"employment_status": "aktif", "status_note": f"Blacklist dicabut: {note}"},
                                        "Keputusan antrean Blacklist", "blacklist_lifted")
            data = _json_dict(r["payload_json"])
            data.pop("blacklist_ack", None)
            result = apply_employee_sync(conn, [{**data, "employee_name": emp["employee_name"], "nik": data.get("nik") or emp["nik"]}],
                                         source=r["source"], requested_by=actor.get("username", ""), actor=actor, allow_blacklisted={emp["id"]})
            if decision == "approve_once":
                record_history(conn, emp["id"], actor, "blacklist_allowed_once", {}, f"Data dari {r['source']} diizinkan sekali: {note}")
        status = "rejected" if decision == "reject" else "approved"
        conn.execute("UPDATE employee_reviews SET status=?, decided_at=?, decided_by=?, decision_note=? WHERE id=?",
                     (status, utc_now(), actor.get("username", ""), f"[{decision}] {note}".strip(), review_id))
        write_audit(conn, actor, "employee_blacklist_" + {"approve_once": "allowed_once", "lift": "approved", "reject": "rejected"}[decision],
                    {"employee": emp["employee_name"] if emp else "", "source": r["source"], "note": note}, "employee", r["employee_id"])
    return {"ok": True, "decision": decision, "sync": result}
