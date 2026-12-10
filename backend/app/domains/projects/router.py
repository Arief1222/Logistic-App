"""Endpoint HTTP domain projects. Logika ada di modul service domain ini."""
from __future__ import annotations

import json
import re
from datetime import timedelta
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import JSONResponse, Response
from starlette.concurrency import run_in_threadpool

from app.core import xlsx as _xlsx
from app.core.database import MODULE_DOC_ID_RE, db, utc_now
from app.domains.auth.service import (
    ENDPOINT_ACCESS,
    OWNER_ONLY_ENDPOINTS,
    _now,
    actor_sites,
    auth,
    principal_of,
    site_allowed,
    write_audit,
)
from app.domains.backup.service import _meta_get, _meta_set, run_backup
from app.domains.projects import store as project_store
from app.domains.projects.absensi_reader import collect_absensi_project_employees
from app.domains.projects.alerts import _norm_person
from app.domains.projects.module_files import _mf_path
from app.domains.projects.module_store import _module_audit, _sync_audit, apply_employee_sync, persist_sync_conflicts
from app.domains.projects.scm_state import SCM_STATE_MAX_BYTES, _project_migration, _scm_legacy_state, _scm_rev, _scope_fn
from app.domains.projects.xlsx import XLSX_MAX_BYTES

router = APIRouter()

@router.get("/api/v1/shelter/module-store/{module}", dependencies=[Depends(auth)])
def get_module_documents(module: str, ids: str = ""):
    if module not in {"absensi", "jnt"}:
        raise HTTPException(status_code=400, detail="Modul tidak valid.")
    wanted = [x for x in ids.split(",") if re.fullmatch(MODULE_DOC_ID_RE, x)][:250]
    if not wanted:
        return {"items": {}}
    marks = ",".join("?" for _ in wanted)
    with db() as conn:
        rows = conn.execute(f"SELECT doc_id,payload_json,revision,updated_at FROM module_store WHERE module=? AND doc_id IN ({marks})", [module, *wanted]).fetchall()
        return {"items": {row["doc_id"]: {"data": project_store.get_payload(conn, module, row["doc_id"], row["payload_json"]), "revision": row["revision"],
                                          "updated_at": row["updated_at"]} for row in rows}}


@router.get("/api/v1/shelter/module-store/{module}/{doc_id}", dependencies=[Depends(auth)])
def get_module_document(module: str, doc_id: str):
    if module not in {"absensi", "jnt"} or not re.fullmatch(MODULE_DOC_ID_RE, doc_id):
        raise HTTPException(status_code=400, detail="Identitas dokumen modul tidak valid.")
    with db() as conn:
        row = conn.execute("SELECT payload_json, revision, updated_at FROM module_store WHERE module=? AND doc_id=?", (module, doc_id)).fetchone()
        if not row:
            return {"exists": False, "data": None, "revision": 0, "updated_at": None}
        return {"exists": True, "data": project_store.get_payload(conn, module, doc_id, row["payload_json"]), "revision": row["revision"],
                "updated_at": row["updated_at"]}


@router.put("/api/v1/shelter/module-store/{module}/{doc_id}", dependencies=[Depends(auth)])
def put_module_document(module: str, doc_id: str, payload: dict[str, Any], request: Request = None):
    if module not in {"absensi", "jnt"} or not re.fullmatch(MODULE_DOC_ID_RE, doc_id):
        raise HTTPException(status_code=400, detail="Identitas dokumen modul tidak valid.")
    if "data" not in payload:
        raise HTTPException(status_code=400, detail="Properti data wajib dikirim.")
    try:
        encoded = json.dumps(payload["data"], ensure_ascii=False, separators=(",", ":"))
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail="Data modul bukan JSON yang valid.")
    if len(encoded.encode("utf-8")) > 2_000_000:
        raise HTTPException(status_code=413, detail="Dokumen terlalu besar (maksimum 2 MB per dokumen).")
    base_revision = payload.get("base_revision")
    if base_revision is not None and (isinstance(base_revision, bool) or not isinstance(base_revision, int) or base_revision < 0):
        raise HTTPException(status_code=400, detail="base_revision harus bilangan bulat >= 0.")
    stamp = utc_now()
    with db() as conn:
        current = conn.execute("SELECT revision FROM module_store WHERE module=? AND doc_id=?", (module, doc_id)).fetchone()
        current_revision = current["revision"] if current else 0
        if base_revision is not None and current_revision != base_revision:
            # Opsional (kompatibel dengan klien lama): tolak simpan bila dokumen sudah diubah orang lain.
            return JSONResponse(status_code=409, content={
                "detail": "Data ini sudah diubah dari perangkat/pengguna lain. Data terbaru dimuat ulang; ulangi perubahan Anda.",
                "revision": current_revision})
        if module == "jnt" and doc_id.startswith("vault") and project_store.rows_enabled(conn):
            raise HTTPException(status_code=409, detail="Data SCM sudah dipindahkan ke penyimpanan baru. Muat ulang halaman.")
        stored = project_store.store_payload(conn, module, doc_id, payload["data"])
        conn.execute("""INSERT INTO module_store(module,doc_id,payload_json,revision,updated_at)
            VALUES(?,?,?,1,?) ON CONFLICT(module,doc_id) DO UPDATE SET
            payload_json=excluded.payload_json, revision=module_store.revision+1, updated_at=excluded.updated_at""",
            (module, doc_id, stored, stamp))
        row = conn.execute("SELECT revision FROM module_store WHERE module=? AND doc_id=?", (module, doc_id)).fetchone()
        _module_audit(conn, principal_of(request), "module_doc_saved", module, doc_id,
                      {"revision": row["revision"], "size": len(encoded), "new": current is None})
    return {"ok": True, "revision": row["revision"], "updated_at": stamp}


@router.delete("/api/v1/shelter/module-store/{module}/{doc_id}", dependencies=[Depends(auth)])
def delete_module_document(module: str, doc_id: str, request: Request = None):
    if module not in {"absensi", "jnt"} or not re.fullmatch(MODULE_DOC_ID_RE, doc_id):
        raise HTTPException(status_code=400, detail="Identitas dokumen modul tidak valid.")
    with db() as conn:
        row = conn.execute("SELECT revision, length(payload_json) AS size FROM module_store WHERE module=? AND doc_id=?", (module, doc_id)).fetchone()
        conn.execute("DELETE FROM module_store WHERE module=? AND doc_id=?", (module, doc_id))
        project_store.delete_rows(conn, module, doc_id)
        if row:
            _module_audit(conn, principal_of(request), "module_doc_deleted", module, doc_id, {"revision": row["revision"], "size": row["size"]})
    return {"ok": True}


@router.post("/api/v1/shelter/module-employees/sync", dependencies=[Depends(auth)])
def sync_module_employees(payload: dict[str, Any], request: Request = None):
    """Add/update employee profiles sent by a module."""
    source = str(payload.get("source") or "").strip()[:40]
    items = payload.get("items")
    if source not in {"absensi-salary-invoice", "jnt-cargo"} or not isinstance(items, list) or len(items) > 5000:
        raise HTTPException(status_code=400, detail="Permintaan sinkronisasi karyawan tidak valid.")
    actor = principal_of(request) or {}
    with db() as conn:
        result = apply_employee_sync(conn, items, source=f"sinkron {source}", requested_by=actor.get("username", ""), actor=actor)
        result["conflict_store"] = persist_sync_conflicts(conn, f"sinkron {source}", result)
        _sync_audit(conn, actor, source, result)
    return result


@router.get("/api/v1/shelter/sync-conflicts", dependencies=[Depends(auth)])
def list_sync_conflicts(status: str = "open", source: str | None = None, request: Request = None):
    actor = principal_of(request) or {}
    clauses, params = [], []
    if status in ("open", "resolved", "dismissed"):
        clauses.append("status=?"); params.append(status)
    if source:
        clauses.append("source=?"); params.append(source)
    where = (" WHERE " + " AND ".join(clauses)) if clauses else ""
    with db() as conn:
        rows = conn.execute(f"SELECT * FROM sync_conflicts{where} ORDER BY last_seen DESC LIMIT 1000", params).fetchall()
        counts = {r["status"]: r["n"] for r in conn.execute("SELECT status, COUNT(*) n FROM sync_conflicts GROUP BY status")}
    items = [dict(r) for r in rows if site_allowed(actor, r["site"]) or actor_sites(actor) is None]
    for it in items:
        it.pop("detail_json", None)
    return {"items": items, "counts": counts}


@router.patch("/api/v1/shelter/sync-conflicts/{conflict_id}", dependencies=[Depends(auth)])
def update_sync_conflict(conflict_id: str, payload: dict[str, Any], request: Request = None):
    status = str(payload.get("status") or "")
    if status not in ("open", "resolved", "dismissed"):
        raise HTTPException(status_code=400, detail="Status harus open, resolved, atau dismissed.")
    note = str(payload.get("note") or "").strip()[:300]
    actor = principal_of(request) or {}
    with db() as conn:
        row = conn.execute("SELECT * FROM sync_conflicts WHERE id=?", (conflict_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Catatan konflik tidak ditemukan.")
        conn.execute("UPDATE sync_conflicts SET status=?, note=?, resolved_at=?, resolved_by=? WHERE id=?",
                     (status, note, utc_now() if status != "open" else "", actor.get("username", "") if status != "open" else "", conflict_id))
        write_audit(conn, actor, "sync_conflict_" + status, {"name": row["name"], "reason": row["reason"][:200], "note": note}, "sync_conflict", conflict_id)
    return {"ok": True}


@router.post("/api/v1/shelter/module-employees/sync-from-store", dependencies=[Depends(auth)])
def sync_module_employees_from_store(request: Request = None):
    """Sinkronkan karyawan seluruh proyek GW SUB/GW SEA dari database pusat tanpa membuka modul."""
    actor = principal_of(request) or {}
    with db() as conn:
        items, summary = collect_absensi_project_employees(conn)
        result = apply_employee_sync(conn, items, source="sinkron absensi-salary-invoice", requested_by=actor.get("username", ""), actor=actor)
        result["conflict_store"] = persist_sync_conflicts(conn, "sinkron absensi-salary-invoice", result)
        _sync_audit(conn, actor, "absensi-salary-invoice (pusat)", result)
    result.update({"source": "absensi-salary-invoice", "workspaces": summary, "received": len(items), "synced_at": utc_now()})
    return result


@router.post("/api/v1/shelter/module-names-check", dependencies=[Depends(auth)])
def module_names_check(payload: dict[str, Any]):
    """Modul mengirim daftar nama di absensinya; server menjawab nama mana yang tidak ada di Master Data. Nama tidak disimpan."""
    names = [str(n)[:120] for n in (payload.get("names") or []) if str(n).strip()][:3000]
    with db() as conn:
        known = {_norm_person(r["employee_name"]) for r in conn.execute("SELECT employee_name FROM employees").fetchall()}
    unknown = sorted({n for n in names if _norm_person(n) and _norm_person(n) not in known})
    return {"unknown": unknown[:500], "count": len(unknown)}


@router.get("/api/v1/shelter/module-files/{module}", dependencies=[Depends(auth)])
def list_module_files(module: str, pids: str = ""):
    if module != "jnt":
        raise HTTPException(status_code=400, detail="Modul tidak valid.")
    wanted = [p for p in pids.split(",") if re.fullmatch(r"[\w-]{1,80}", p)][:50]
    if not wanted:
        return {"items": []}
    with db() as conn:
        rows = conn.execute(f"SELECT id, pid, size_bytes, updated_at FROM module_files WHERE module=? AND pid IN ({','.join('?' * len(wanted))})",
                            [module, *wanted]).fetchall()
    return {"items": [dict(r) for r in rows]}


@router.get("/api/v1/shelter/module-files/{module}/{fid}", dependencies=[Depends(auth)])
def get_module_file(module: str, fid: str):
    if module != "jnt" or not re.fullmatch(r"[\w-]{1,80}", fid):
        raise HTTPException(status_code=400, detail="Identitas file tidak valid.")
    path = _mf_path(module, fid)
    if not path.is_file():
        raise HTTPException(status_code=404, detail="File tidak ditemukan.")
    return JSONResponse(json.loads(path.read_text("utf-8")))


@router.put("/api/v1/shelter/module-files/{module}/{fid}", dependencies=[Depends(auth)])
def put_module_file(module: str, fid: str, payload: dict[str, Any], request: Request = None):
    """Simpan salinan gambar absensi SCM (V58: tanpa enkripsi; iv & mi kosong)."""
    if module != "jnt" or not re.fullmatch(r"[\w-]{1,80}", fid):
        raise HTTPException(status_code=400, detail="Identitas file tidak valid.")
    pid = str(payload.get("pid") or "")
    if not re.fullmatch(r"[\w-]{1,80}", pid) or set(payload) - {"pid", "iv", "d", "mi", "m"}:
        raise HTTPException(status_code=400, detail="Isi file tidak valid.")
    for k in ("iv", "d", "mi", "m"):
        if not isinstance(payload.get(k), str) or not re.fullmatch(r"[A-Za-z0-9+/=_-]*", payload[k]):
            raise HTTPException(status_code=400, detail="Isi file harus berupa base64.")
    raw = json.dumps(payload, separators=(",", ":"))
    if len(raw) > 6 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="Gambar terlalu besar (maksimal 6 MB setelah enkripsi).")
    path = _mf_path(module, fid)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(raw, "utf-8")
    now = utc_now()
    with db() as conn:
        new = not conn.execute("SELECT 1 FROM module_files WHERE module=? AND id=?", (module, fid)).fetchone()
        conn.execute("""INSERT INTO module_files(module,id,pid,size_bytes,created_at,updated_at) VALUES(?,?,?,?,?,?)
            ON CONFLICT(module,id) DO UPDATE SET pid=excluded.pid, size_bytes=excluded.size_bytes, updated_at=excluded.updated_at""",
                     (module, fid, pid, len(raw), now, now))
        if new:
            _module_audit(conn, principal_of(request), "module_file_saved", module, fid, {"size": len(raw)})
    return {"ok": True}


@router.delete("/api/v1/shelter/module-files/{module}/{fid}", dependencies=[Depends(auth)])
def delete_module_file(module: str, fid: str, request: Request = None):
    if module != "jnt" or not re.fullmatch(r"[\w-]{1,80}", fid):
        raise HTTPException(status_code=400, detail="Identitas file tidak valid.")
    _mf_path(module, fid).unlink(missing_ok=True)
    with db() as conn:
        conn.execute("DELETE FROM module_files WHERE module=? AND id=?", (module, fid))
        _module_audit(conn, principal_of(request), "module_file_deleted", module, fid, {})
    return {"ok": True}


ENDPOINT_ACCESS.update({
    "module_names_check": (("salaryModule", "jntModule"), "view"),
    "list_module_files": ("jntModule", "view"), "get_module_file": ("jntModule", "view"),
    "put_module_file": ("jntModule", "edit"), "delete_module_file": ("jntModule", "edit"),
})


@router.get("/api/v1/projects/scm/state", dependencies=[Depends(auth)])
def get_scm_state(request: Request = None):
    """State SCM lengkap (tanpa enkripsi). Akun ber-site hanya menerima proyek site-nya."""
    actor = principal_of(request) or {}
    with db() as conn:
        if not project_store.rows_enabled(conn):
            # Belum dipindahkan: tampilkan data lama (baca saja) agar pekerjaan tidak terhenti.
            try:
                legacy = _scm_legacy_state(conn)
            except HTTPException:
                legacy = None
            if legacy:
                allow = _scope_fn(actor)
                legacy["ps"] = {k: v for k, v in (legacy.get("ps") or {}).items() if isinstance(v, dict) and allow(project_store.scm_site(v))}
            return {"migrated": False, "state": legacy, "rev": 0, "readonly": True}
        state = project_store.scm_compose(conn, _scope_fn(actor))
        return {"migrated": True, "state": state, "rev": _scm_rev(conn)}


@router.put("/api/v1/projects/scm/state", dependencies=[Depends(auth)])
async def put_scm_state(request: Request):
    actor = principal_of(request) or {}
    raw = await request.body()
    if len(raw) > SCM_STATE_MAX_BYTES:
        raise HTTPException(status_code=413, detail="Data SCM terlalu besar.")
    try:
        body = json.loads(raw or b"{}")
    except ValueError:
        raise HTTPException(status_code=400, detail="Data bukan JSON yang valid.")
    state, base = body.get("state"), body.get("base_rev")
    if not isinstance(state, dict) or not isinstance(state.get("ps"), dict):
        raise HTTPException(status_code=400, detail="State SCM tidak valid.")
    with db() as conn:
        if not project_store.rows_enabled(conn):
            raise HTTPException(status_code=423, detail="Data proyek belum dipindahkan ke penyimpanan baru. Minta akun kunci menjalankan Pengaturan → Pengguna & Akses → Pemindahan data proyek.")
        cur = _scm_rev(conn)
        if isinstance(base, int) and base != cur:
            return JSONResponse(status_code=409, content={"detail": "Data SCM sudah diubah dari perangkat/pengguna lain. Data terbaru dimuat ulang.", "rev": cur})
        stats = project_store.scm_decompose(conn, state, _scope_fn(actor), actor.get("username", ""), check=True)
        _meta_set(conn, "scm_state_rev", cur + 1)
        if stats["projects"] or stats["deleted"]:
            since = (_now() - timedelta(minutes=10)).isoformat()
            if not conn.execute("SELECT 1 FROM audit_log WHERE action='scm_saved' AND username=? AND at>? LIMIT 1", (actor.get("username", ""), since)).fetchone():
                write_audit(conn, actor, "scm_saved", stats, "module:jnt", "state")
    return {"ok": True, "rev": cur + 1, "stats": stats}


@router.get("/api/v1/admin/project-migration", dependencies=[Depends(auth)])
def project_migration_status():
    with db() as conn:
        return {"enabled": project_store.rows_enabled(conn), "last": _meta_get(conn, "project_migration", None),
                "legacy_docs": conn.execute("SELECT COUNT(*) FROM module_store WHERE payload_json<>?", (project_store.MARKER,)).fetchone()[0]}


@router.post("/api/v1/admin/project-migration/preview", dependencies=[Depends(auth)])
def project_migration_preview(request: Request = None):
    rep = _project_migration(apply=False)
    with db() as conn:
        write_audit(conn, principal_of(request), "project_migration_preview", {"differences": len(rep["differences"])})
    return rep


@router.post("/api/v1/admin/project-migration/apply", dependencies=[Depends(auth)])
def project_migration_apply(request: Request = None):
    with db() as conn:
        if project_store.rows_enabled(conn) and not conn.execute("SELECT COUNT(*) FROM module_store WHERE payload_json<>? AND module='absensi'", (project_store.MARKER,)).fetchone()[0] \
                and not conn.execute("SELECT 1 FROM module_store WHERE module='jnt' AND doc_id='vault-meta'").fetchone():
            return {"applied": False, "already": True, "differences": []}
    run_backup(principal_of(request), reason="sebelum pemindahan data proyek")
    rep = _project_migration(apply=True)
    with db() as conn:
        write_audit(conn, principal_of(request), "project_migration_applied" if rep["applied"] else "project_migration_blocked",
                    {"differences": rep["differences"][:20], "gw_docs": rep["gw"]["docs"], "scm_projects": len(rep["scm"]["projects"])})
    return rep


OWNER_ONLY_ENDPOINTS.update({"project_migration_status", "project_migration_preview", "project_migration_apply"})
ENDPOINT_ACCESS.update({"get_scm_state": ("jntModule", "view"), "put_scm_state": ("jntModule", "edit")})


@router.post("/api/v1/xlsx/read", dependencies=[Depends(auth)])
async def xlsx_read(request: Request, name: str = "file.xlsx", mode: str = "sheetjs"):
    data = await request.body()
    if len(data) > XLSX_MAX_BYTES:
        raise HTTPException(status_code=413, detail="File terlalu besar (maksimal 25 MB).")
    try:
        if mode == "rows":
            return await run_in_threadpool(_xlsx.read_rows, data, name)
        return await run_in_threadpool(_xlsx.read_sheetjs, data, name)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception:
        raise HTTPException(status_code=400, detail="File tidak bisa dibaca sebagai Excel/CSV. Pastikan formatnya .xlsx atau .csv.")


@router.post("/api/v1/xlsx/build", dependencies=[Depends(auth)])
async def xlsx_build(request: Request):
    raw = await request.body()
    if len(raw) > 60 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="Isi workbook terlalu besar.")
    try:
        body = json.loads(raw)
        fn = _xlsx.build_exceljs if body.get("kind") == "exceljs" else _xlsx.build_sheetjs
        out = await run_in_threadpool(fn, body.get("book") or {})
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    return Response(content=out, media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={"Cache-Control": "no-store"})


ENDPOINT_ACCESS.update({"xlsx_read": (("salaryModule", "jntModule"), "view"), "xlsx_build": (("salaryModule", "jntModule"), "view")})


@router.post("/api/v1/shelter/module-names-status", dependencies=[Depends(auth)])
def module_names_status(payload: dict[str, Any], request: Request = None):
    """V58 (B6): status Master Data untuk daftar nama (resign/blacklist) — dipakai saat membuat proyek periode baru."""
    actor = principal_of(request) or {}
    site = str(payload.get("site") or "")
    names = [str(n)[:120] for n in (payload.get("names") or []) if str(n).strip()][:3000]
    out: dict[str, Any] = {}
    with db() as conn:
        lk = project_store.Linker(conn)
        for n in names:
            emp = lk.get(lk.find("", n, site))
            if emp and emp["employment_status"] in ("resign", "blacklist") and site_allowed(actor, emp["site_name"]):
                out[n] = {"status": emp["employment_status"], "at": str(emp.get("status_changed_at") or "")[:10]}
    return {"items": out}


ENDPOINT_ACCESS.update({"module_names_status": (("salaryModule", "jntModule"), "view")})
