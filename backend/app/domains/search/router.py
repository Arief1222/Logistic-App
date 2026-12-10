"""Endpoint HTTP domain search. Logika ada di modul service domain ini."""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, Request

from app.core.database import db
from app.domains.auth.service import ANY_USER_ENDPOINTS, auth, has_access, principal_of, site_allowed, site_scope_clause
from app.domains.documents.common import _search_clause
from app.domains.projects.module_store import EMPLOYEE_STATUSES

router = APIRouter()

# ===========================================================================
# V58 — Pencarian global (Ctrl+K)
# ===========================================================================
@router.get("/api/v1/search", dependencies=[Depends(auth)])
def global_search(q: str = "", request: Request = None):
    """Cari karyawan, proyek, nomor kontrak, dan invoice — hanya yang boleh dilihat akun (menu & site)."""
    actor = principal_of(request) or {}
    q = (q or "").strip()[:80]
    if len(q) < 2:
        return {"items": []}
    like = f"%{q}%"
    out: list[dict[str, Any]] = []
    sc, sp = site_scope_clause(actor)
    with db() as conn:
        if has_access(actor, "employees"):
            c, p = _search_clause(q)
            where = c + (f" AND {sc}" if sc else "")
            for r in conn.execute(f"""SELECT e.id, e.employee_name, e.site_name, e.employment_type, e.employment_status FROM employees e
                    WHERE {where} ORDER BY CASE e.employment_status WHEN 'aktif' THEN 0 ELSE 1 END, e.employee_name COLLATE NOCASE LIMIT 8""", [*p, *sp]):
                out.append({"type": "karyawan", "id": r["id"], "title": r["employee_name"],
                            "sub": " · ".join(x for x in (r["site_name"] or "Belum ditempatkan", r["employment_type"],
                                                          EMPLOYEE_STATUSES.get(r["employment_status"], "")) if x),
                            "go": {"tab": "employees", "employee": r["id"]}})
        for kind, table, num, end in (("pkwt", "pkwt_contracts", "contract_number", "end_date"), ("pkhl", "pkhl_documents", "contract_number", "valid_until")):
            if not has_access(actor, kind):
                continue
            for r in conn.execute(f"""SELECT d.{num} AS num, d.{end} AS endd, e.id, e.employee_name, e.site_name FROM {table} d JOIN employees e ON e.id=d.employee_id
                    WHERE d.is_deleted=0 AND d.{num} LIKE ?{(' AND ' + sc) if sc else ''} LIMIT 5""", [like, *sp]):
                out.append({"type": kind.upper(), "id": r["id"], "title": r["num"], "sub": f"{r['employee_name']} · {r['site_name'] or '-'}"
                            + (f" · berakhir {r['endd']}" if r["endd"] else ""), "go": {"tab": kind, "employee": r["id"]}})
        mods = [m for m, menu in (("absensi", "salaryModule"), ("jnt", "jntModule")) if has_access(actor, menu)]
        if mods:
            for r in conn.execute(f"""SELECT id, module, site, name, period FROM projects WHERE module IN ({','.join('?' * len(mods))})
                    AND (name LIKE ? OR site LIKE ?) ORDER BY period DESC LIMIT 8""", [*mods, like, like]):
                if not site_allowed(actor, r["site"]):
                    continue
                out.append({"type": "proyek", "id": r["id"], "title": r["name"] or r["site"], "sub": f"{'Gateway' if r['module'] == 'absensi' else 'SCM'} · {r['site']} · {r['period']}",
                            "go": {"tab": "salaryModule" if r["module"] == "absensi" else "jntModule"}})
            for r in conn.execute(f"""SELECT id, module, number, client, project_name, site, status FROM invoices WHERE is_void=0 AND module IN ({','.join('?' * len(mods))})
                    AND (number LIKE ? OR client LIKE ? OR project_name LIKE ?) ORDER BY issued_at DESC LIMIT 5""", [*mods, like, like, like]):
                if not site_allowed(actor, r["site"]):
                    continue
                out.append({"type": "invoice", "id": r["id"], "title": r["number"], "sub": f"{(r['client'] or '').splitlines()[0] if r['client'] else '-'} · {r['project_name']} · {r['status']}",
                            "go": {"tab": "salaryModule" if r["module"] == "absensi" else "jntModule"}})
    return {"items": out[:30]}


ANY_USER_ENDPOINTS.add("global_search")
