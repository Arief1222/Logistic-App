"""Endpoint HTTP domain export_templates. Logika ada di modul service domain ini."""
from __future__ import annotations

import json
import re
import uuid
from datetime import datetime
from io import BytesIO
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse

from app.core.database import db, utc_now
from app.domains.auth.service import ENDPOINT_ACCESS, _wib_tz, auth, has_access, principal_of, require_access, write_audit
from app.domains.export_templates import render as export_render
from app.domains.export_templates import schema as export_schema
from app.domains.export_templates.service import (
    _TPL_EDIT,
    _TPL_VIEW,
    _audit_tpl,
    _build,
    _builtin_definition,
    _check_scope,
    _check_target,
    _mask_nik_short,
    _sample_build,
    _save_version,
    _scope_menu,
    _template_name,
    _tpl_public,
    _tpl_row,
    _validate_or_400,
    resolve_template,
    workbook_preview,
)
from app.domains.gateway.daily_import import _central_by_nik
from app.domains.jobs.service import start_job

router = APIRouter()

# ------------------------------------------------------------------ daftar & ambil
@router.get("/api/v1/export-templates", dependencies=[Depends(auth)])
def list_export_templates(request: Request, scope: str = "gw", target: str = "", archived: bool = False):
    actor = principal_of(request) or {}
    scope = _check_scope(scope)
    target = _check_target(scope, target)
    with db() as conn:
        rows = conn.execute("SELECT * FROM export_templates WHERE scope=? AND is_archived=? ORDER BY is_builtin DESC, name COLLATE NOCASE",
                            (scope, 1 if archived else 0)).fetchall()
        default = resolve_template(conn, scope, target)
    return {"items": [_tpl_public(r) for r in rows], "default_id": default["id"], "scope": scope, "target": target,
            "can_edit": has_access(actor, "export_template", "edit")}


@router.get("/api/v1/export-templates/schema", dependencies=[Depends(auth)])
def export_template_schema(request: Request = None):
    return export_schema.describe()


@router.get("/api/v1/export-templates/{tid}", dependencies=[Depends(auth)])
def get_export_template(tid: str, request: Request = None):
    with db() as conn:
        return _tpl_public(_tpl_row(conn, tid), with_def=True)


@router.get("/api/v1/export-templates/{tid}/versions", dependencies=[Depends(auth)])
def export_template_versions(tid: str, request: Request = None):
    with db() as conn:
        _tpl_row(conn, tid)
        rows = conn.execute("SELECT version, name, note, created_by, created_at FROM export_template_versions WHERE template_id=? "
                            "ORDER BY version DESC", (tid,)).fetchall()
    return {"items": [dict(r) for r in rows]}


# ------------------------------------------------------------------ ubah
@router.post("/api/v1/export-templates", dependencies=[Depends(auth)])
def create_export_template(payload: dict[str, Any], request: Request = None):
    actor = principal_of(request) or {}
    scope = _check_scope(payload.get("scope"))
    target = _check_target(scope, payload.get("target"))
    name = _template_name(payload.get("name"))
    d = _validate_or_400(payload.get("definition") if payload.get("definition") is not None else _builtin_definition(scope))
    js = json.dumps(d, ensure_ascii=False)
    tid, stamp = uuid.uuid4().hex, utc_now()
    with db() as conn:
        conn.execute("""INSERT INTO export_templates(id,name,scope,target,is_default,is_archived,is_builtin,preset_key,definition_json,version,
                        created_by,updated_by,created_at,updated_at) VALUES(?,?,?,?,0,0,0,'',?,1,?,?,?,?)""",
                     (tid, name, scope, target, js, actor.get("username", ""), actor.get("username", ""), stamp, stamp))
        _save_version(conn, tid, 1, name, js, str(payload.get("note") or "Dibuat"), actor)
        r = _tpl_row(conn, tid)
        _audit_tpl(conn, actor, "export_template_created", r)
        return _tpl_public(r, with_def=True)


@router.put("/api/v1/export-templates/{tid}", dependencies=[Depends(auth)])
def update_export_template(tid: str, payload: dict[str, Any], request: Request = None):
    actor = principal_of(request) or {}
    with db() as conn:
        r = _tpl_row(conn, tid)
        if r["is_builtin"]:
            raise HTTPException(status_code=400, detail="Template bawaan tidak bisa diubah. Gunakan Duplikat lalu ubah salinannya.")
        base = payload.get("base_version")
        if base is not None and base != r["version"]:
            raise HTTPException(status_code=409, detail=f"Template sudah diubah orang lain (versi {r['version']}). Muat ulang lalu ulangi.")
        name = _template_name(payload.get("name", r["name"]))
        target = _check_target(r["scope"], payload.get("target", r["target"]))
        d = _validate_or_400(payload["definition"]) if "definition" in payload else json.loads(r["definition_json"])
        js = json.dumps(d, ensure_ascii=False)
        if js == r["definition_json"] and name == r["name"] and target == r["target"]:
            return _tpl_public(r, with_def=True)
        ver = r["version"] + 1
        if target != r["target"] and r["is_default"]:
            conn.execute("UPDATE export_templates SET is_default=0 WHERE id=?", (tid,))
        conn.execute("UPDATE export_templates SET name=?, target=?, definition_json=?, version=?, updated_by=?, updated_at=? WHERE id=?",
                     (name, target, js, ver, actor.get("username", ""), utc_now(), tid))
        _save_version(conn, tid, ver, name, js, str(payload.get("note") or ""), actor)
        r = _tpl_row(conn, tid)
        _audit_tpl(conn, actor, "export_template_updated", r)
        return _tpl_public(r, with_def=True)


@router.post("/api/v1/export-templates/{tid}/duplicate", dependencies=[Depends(auth)])
def duplicate_export_template(tid: str, payload: dict[str, Any] | None = None, request: Request = None):
    actor = principal_of(request) or {}
    payload = payload or {}
    with db() as conn:
        src = _tpl_row(conn, tid)
        name = _template_name(payload.get("name") or f"{src['name']} (salinan)"[:80])
    return create_export_template({"scope": src["scope"], "target": payload.get("target", src["target"]), "name": name,
                                   "definition": json.loads(src["definition_json"]), "note": f"Duplikat dari {src['name']} v{src['version']}"},
                                  request)


@router.post("/api/v1/export-templates/{tid}/archive", dependencies=[Depends(auth)])
def archive_export_template(tid: str, payload: dict[str, Any] | None = None, request: Request = None):
    actor = principal_of(request) or {}
    archived = bool((payload or {}).get("archived", True))
    with db() as conn:
        r = _tpl_row(conn, tid)
        if r["is_builtin"] and archived:
            raise HTTPException(status_code=400, detail="Template bawaan tidak bisa diarsipkan.")
        conn.execute("UPDATE export_templates SET is_archived=?, is_default=CASE WHEN ? THEN 0 ELSE is_default END, updated_by=?, updated_at=? WHERE id=?",
                     (1 if archived else 0, 1 if archived else 0, actor.get("username", ""), utc_now(), tid))
        r = _tpl_row(conn, tid)
        _audit_tpl(conn, actor, "export_template_archived" if archived else "export_template_unarchived", r)
        return _tpl_public(r)


@router.post("/api/v1/export-templates/{tid}/default", dependencies=[Depends(auth)])
def set_default_export_template(tid: str, payload: dict[str, Any] | None = None, request: Request = None):
    """Jadikan default untuk target tertentu (kode Gateway / ID proyek SCM; kosong = berlaku umum)."""
    actor = principal_of(request) or {}
    with db() as conn:
        r = _tpl_row(conn, tid)
        if r["is_archived"]:
            raise HTTPException(status_code=400, detail="Template yang diarsipkan tidak bisa dijadikan default.")
        target = _check_target(r["scope"], (payload or {}).get("target", r["target"]))
        if target != r["target"] and not r["is_builtin"]:
            conn.execute("UPDATE export_templates SET target=? WHERE id=?", (target, tid))
        elif target != r["target"]:
            raise HTTPException(status_code=400, detail="Template bawaan berlaku umum. Duplikat dulu untuk menjadikannya default Gateway/proyek tertentu.")
        conn.execute("UPDATE export_templates SET is_default=0 WHERE scope=? AND target=?", (r["scope"], target))
        conn.execute("UPDATE export_templates SET is_default=1, updated_by=?, updated_at=? WHERE id=?", (actor.get("username", ""), utc_now(), tid))
        r = _tpl_row(conn, tid)
        _audit_tpl(conn, actor, "export_template_default_set", r)
        return _tpl_public(r)


@router.post("/api/v1/export-templates/{tid}/restore", dependencies=[Depends(auth)])
def restore_export_template_version(tid: str, payload: dict[str, Any], request: Request = None):
    """Kembali ke versi sebelumnya: isi versi lama disimpan sebagai versi baru (riwayat tidak dihapus)."""
    actor = principal_of(request) or {}
    try:
        version = int(payload.get("version"))
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail="Versi tidak valid.")
    with db() as conn:
        r = _tpl_row(conn, tid)
        old = conn.execute("SELECT * FROM export_template_versions WHERE template_id=? AND version=?", (tid, version)).fetchone()
        if old is None:
            raise HTTPException(status_code=404, detail="Versi tidak ditemukan.")
    return update_export_template(tid, {"name": old["name"], "definition": json.loads(old["definition_json"]),
                                        "note": f"Dikembalikan ke versi {version}"}, request)


@router.delete("/api/v1/export-templates/{tid}", dependencies=[Depends(auth)])
def delete_export_template(tid: str, request: Request = None):
    """Hapus permanen hanya untuk template yang sudah diarsipkan (riwayat versi ikut terhapus; tercatat di audit)."""
    actor = principal_of(request) or {}
    with db() as conn:
        r = _tpl_row(conn, tid)
        if r["is_builtin"]:
            raise HTTPException(status_code=400, detail="Template bawaan tidak bisa dihapus.")
        if not r["is_archived"]:
            raise HTTPException(status_code=400, detail="Arsipkan template dulu sebelum menghapus permanen.")
        _audit_tpl(conn, actor, "export_template_deleted", r)
        conn.execute("DELETE FROM export_template_versions WHERE template_id=?", (tid,))
        conn.execute("DELETE FROM export_templates WHERE id=?", (tid,))
    return {"ok": True}


@router.post("/api/v1/export-templates/preview", dependencies=[Depends(auth)])
def preview_export_template(payload: dict[str, Any], request: Request = None):
    """Pratinjau tanpa menyimpan: definisi dari editor (belum disimpan) atau template_id. sample=true → data rekaan."""
    actor = principal_of(request) or {}
    scope = _check_scope(payload.get("scope"))
    require_access(actor, (_scope_menu(scope), "export_template"), "view")
    target = _check_target(scope, payload.get("target"))
    with db() as conn:
        if payload.get("definition") is not None:
            defn = _validate_or_400(payload["definition"])
        else:
            defn = json.loads(resolve_template(conn, scope, target, payload.get("template_id"))["definition_json"])
        month = str(payload.get("month") or datetime.now(_wib_tz()).strftime("%Y-%m"))
        if not re.fullmatch(r"\d{4}-(0[1-9]|1[0-2])", month):
            raise HTTPException(status_code=400, detail="Parameter month harus YYYY-MM.")
        sample = bool(payload.get("sample")) or not target
        body = None
        if not sample:
            try:
                body, _, _ = _build(conn, actor, scope, target, defn, month, payload.get("date_from"), payload.get("date_to"))
            except HTTPException as exc:
                if exc.status_code != 404:
                    raise
                sample = True
        if body is None:
            body = _sample_build(scope, defn, month)
    return {"sample": sample, "sheets": workbook_preview(body)}


@router.post("/api/v1/export-templates/sample.xlsx", dependencies=[Depends(auth)])
def sample_export_template(payload: dict[str, Any], request: Request = None):
    actor = principal_of(request) or {}
    scope = _check_scope(payload.get("scope"))
    require_access(actor, (_scope_menu(scope), "export_template"), "view")
    with db() as conn:
        defn = (_validate_or_400(payload["definition"]) if payload.get("definition") is not None
                else json.loads(resolve_template(conn, scope, "", payload.get("template_id"))["definition_json"]))
    month = str(payload.get("month") or datetime.now(_wib_tz()).strftime("%Y-%m"))
    if not re.fullmatch(r"\d{4}-(0[1-9]|1[0-2])", month):
        raise HTTPException(status_code=400, detail="Parameter month harus YYYY-MM.")
    body = _sample_build(scope, defn, month)
    return StreamingResponse(BytesIO(body), media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                             headers={"Content-Disposition": f'attachment; filename="CONTOH-TEMPLATE-{month}.xlsx"', "Cache-Control": "no-store"})


@router.post("/api/v1/export-templates/export", dependencies=[Depends(auth)])
def run_template_export(payload: dict[str, Any], request: Request = None):
    """Ekspor absensi memakai template (job dengan progres). Data absensi asli hanya dibaca."""
    actor = principal_of(request) or {}
    scope = _check_scope(payload.get("scope"))
    require_access(actor, _scope_menu(scope), "view")
    target = _check_target(scope, payload.get("target"))
    if not target:
        raise HTTPException(status_code=400, detail="Pilih Gateway atau proyek SCM.")
    with db() as conn:
        tpl = resolve_template(conn, scope, target, payload.get("template_id") or None)
        tpl_info = {"id": tpl["id"], "name": tpl["name"], "version": tpl["version"]}
        defn = json.loads(tpl["definition_json"])
    month, df, dt = payload.get("month"), payload.get("date_from"), payload.get("date_to")

    def work(p: Any):
        with db() as conn:
            body, stats, filename = _build(conn, actor, scope, target, defn, month, df, dt, p)
            write_audit(conn, actor, "attendance_template_exported", {"scope": scope, "target": target, "template_id": tpl_info["id"],
                                                                      "template": tpl_info["name"], "version": tpl_info["version"],
                                                                      "month": month, "date_from": df, "date_to": dt, **stats})
        n = stats.get("sheets", 0)
        summary = (f"Ekspor selesai {n}/{n} sheet — {stats.get('employees', 0)} karyawan, {stats.get('periksa', 0)} masuk PERIKSA"
                   f" ({', '.join(stats.get('sheet_names') or [])})")
        return {"summary": summary, "filename": filename, "template": tpl_info, **stats}, body, filename
    return start_job("attendance_template_export", actor, work)


@router.get("/api/v1/name-aliases", dependencies=[Depends(auth)])
def list_name_aliases(request: Request, scope: str = "gw", target: str = ""):
    scope = _check_scope(scope)
    target = _check_target(scope, target)
    with db() as conn:
        rows = conn.execute("SELECT * FROM name_aliases WHERE scope=? AND (?='' OR target=? OR target='') ORDER BY alias_name COLLATE NOCASE",
                            (scope, target, target)).fetchall()
        central = _central_by_nik(conn)
    return {"items": [{"id": r["id"], "scope": r["scope"], "target": r["target"], "alias_name": r["alias_name"], "nik": _mask_nik_short(r["nik"]),
                       "employee_name": (central.get(r["nik"]) or {}).get("nama", ""), "note": r["note"], "updated_at": r["updated_at"]}
                      for r in rows]}


@router.post("/api/v1/name-aliases", dependencies=[Depends(auth)])
def save_name_alias(payload: dict[str, Any], request: Request = None):
    actor = principal_of(request) or {}
    scope = _check_scope(payload.get("scope"))
    target = _check_target(scope, payload.get("target"))
    alias = re.sub(r"\s+", " ", str(payload.get("alias_name") or "")).strip()
    key = export_render.name_key(alias)
    nik = re.sub(r"\D", "", str(payload.get("nik") or ""))
    if not key or len(alias) > 120:
        raise HTTPException(status_code=400, detail="Nama di absensi wajib diisi (maksimal 120 karakter).")
    if len(nik) != 16:
        raise HTTPException(status_code=400, detail="NIK harus 16 digit.")
    stamp = utc_now()
    with db() as conn:
        emp = conn.execute("SELECT employee_name, site_name FROM employees WHERE nik=? ORDER BY is_active DESC LIMIT 1", (nik,)).fetchone()
        if emp is None:
            raise HTTPException(status_code=400, detail="NIK tidak ditemukan di Master Data Karyawan.")
        conn.execute("""INSERT INTO name_aliases(id,scope,target,alias_name,alias_key,nik,note,created_by,created_at,updated_at)
                        VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(scope,target,alias_key) DO UPDATE SET
                        alias_name=excluded.alias_name, nik=excluded.nik, note=excluded.note, updated_at=excluded.updated_at""",
                     (uuid.uuid4().hex, scope, target, alias, key, nik, str(payload.get("note") or "")[:200], actor.get("username", ""), stamp, stamp))
        write_audit(conn, actor, "name_alias_saved", {"scope": scope, "target": target, "alias": alias, "nik": _mask_nik_short(nik)})
    return {"ok": True, "employee_name": emp["employee_name"]}


@router.delete("/api/v1/name-aliases/{aid}", dependencies=[Depends(auth)])
def delete_name_alias(aid: str, request: Request = None):
    actor = principal_of(request) or {}
    if not re.fullmatch(r"[0-9a-f]{32}", aid or ""):
        raise HTTPException(status_code=404, detail="Padanan nama tidak ditemukan.")
    with db() as conn:
        r = conn.execute("SELECT * FROM name_aliases WHERE id=?", (aid,)).fetchone()
        if r is None:
            raise HTTPException(status_code=404, detail="Padanan nama tidak ditemukan.")
        conn.execute("DELETE FROM name_aliases WHERE id=?", (aid,))
        write_audit(conn, actor, "name_alias_deleted", {"scope": r["scope"], "target": r["target"], "alias": r["alias_name"]})
    return {"ok": True}
for _name in ("list_export_templates", "export_template_schema", "get_export_template", "export_template_versions",
              "preview_export_template", "sample_export_template", "run_template_export", "list_name_aliases"):
    ENDPOINT_ACCESS[_name] = _TPL_VIEW
for _name in ("create_export_template", "update_export_template", "duplicate_export_template", "archive_export_template",
              "set_default_export_template", "restore_export_template_version", "delete_export_template",
              "save_name_alias", "delete_name_alias"):
    ENDPOINT_ACCESS[_name] = _TPL_EDIT
