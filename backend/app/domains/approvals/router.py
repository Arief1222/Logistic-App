"""Endpoint HTTP domain approvals. Logika ada di modul service domain ini."""
from __future__ import annotations

import json
import math
from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request

from app.core.database import db, utc_now
from app.domains.approvals.service import CHANGE_KIND_LABELS, _change_item, _decide_change_core, load_maker_checker
from app.domains.auth.service import (
    _json_dict,
    _wib_tz,
    actor_sites,
    auth,
    has_access,
    principal_of,
    refresh_roles,
    site_allowed,
    write_audit,
)
from app.domains.exports.service import mask_value
from app.domains.jobs.service import start_job
from app.domains.notifications.service import notify_users, users_with_access
from app.domains.pkhl.zip_import import _PKHL_PROGRESS, _discard_for_request
from app.domains.projects.module_store import _valid_date_text
from app.domains.registration.service import (
    CHANGE_REQUEST_EXPIRE_DAYS,
    REGISTRATION_EXPIRE_DAYS,
    expire_stale_requests,
    public_request,
)

router = APIRouter()

@router.get("/api/v1/approvals", dependencies=[Depends(auth)])
def list_approvals(status: str = "pending", kind: str | None = None, q: str | None = None, date_from: str | None = None,
                   date_to: str | None = None, page: int = 1, limit: int = 50, request: Request = None):
    """Kotak masuk persetujuan terpadu: pendaftaran akun, data karyawan Blacklist yang muncul kembali, dan perubahan berisiko."""
    actor = principal_of(request) or {}
    limit = max(1, min(int(limit or 50), 200)); page = max(1, int(page or 1))
    items: list[dict[str, Any]] = []
    with db() as conn:
        expire_stale_requests(conn)
        refresh_roles(conn)
        st_ok = lambda s: status == "all" or s == status or (status == "rejected" and s in ("rejected", "expired", "cancelled"))
        if kind in (None, "", "registration"):
            for r in conn.execute("SELECT * FROM account_requests ORDER BY created_at DESC LIMIT 2000").fetchall():
                if not st_ok(r["status"]):
                    continue
                d = public_request(r)
                items.append({"type": "registration", "id": r["id"], "kind": "registration", "kind_label": "Pendaftaran akun",
                              "title": f"{r['display_name']} ({r['username']})", "summary": f"Peran diajukan: {d['requested_role_label']}" + (f" · {r['note']}" if r["note"] else ""),
                              "status": r["status"], "requested_by": r["username"], "created_at": r["created_at"], "decided_at": r["decided_at"],
                              "decided_by": r["decided_by"], "decision_note": r["decision_note"], "requested_role": r["requested_role"],
                              "approved_role_label": d["approved_role_label"], "email": r["email"],
                              "can_decide": r["status"] == "pending" and has_access(actor, "approvals", "edit")})
        if kind in (None, "", "blacklist") and has_access(actor, ("blacklist", "approvals"), "view"):
            for r in conn.execute("""SELECT r.*, e.employee_name, e.status_note, e.site_name FROM employee_reviews r
                    LEFT JOIN employees e ON e.id=r.employee_id ORDER BY r.created_at DESC LIMIT 2000""").fetchall():
                if not st_ok(r["status"]) or (actor_sites(actor) is not None and not site_allowed(actor, r["site_name"])):
                    continue
                p = _json_dict(r["payload_json"])
                items.append({"type": "blacklist", "id": r["id"], "kind": "blacklist", "kind_label": "Karyawan Blacklist muncul kembali",
                              "title": r["employee_name"] or "—", "summary": f"Sumber: {r['source']} · Alasan blacklist: {r['status_note'] or '-'}",
                              "status": r["status"], "requested_by": r["requested_by"], "created_at": r["created_at"], "decided_at": r["decided_at"],
                              "decided_by": r["decided_by"], "decision_note": r["decision_note"],
                              "preview": {"name": p.get("employee_name"), "company": p.get("company_name"), "site": p.get("site_name"),
                                          "nik": mask_value(p.get("nik"))},
                              "can_decide": r["status"] == "pending" and has_access(actor, "blacklist", "edit")})
        if kind in (None, "") or kind in CHANGE_KIND_LABELS:
            sql = "SELECT * FROM change_requests" + (" WHERE kind=?" if kind in CHANGE_KIND_LABELS else "") + " ORDER BY created_at DESC LIMIT 2000"
            for r in conn.execute(sql, (kind,) if kind in CHANGE_KIND_LABELS else ()).fetchall():
                if st_ok(r["status"]):
                    items.append(_change_item(r, actor))
        counts = {"registration": conn.execute("SELECT COUNT(*) FROM account_requests WHERE status='pending'").fetchone()[0],
                  "blacklist": conn.execute("SELECT COUNT(*) FROM employee_reviews WHERE status='pending'").fetchone()[0] if has_access(actor, ("blacklist", "approvals"), "view") else 0,
                  "change": conn.execute("SELECT COUNT(*) FROM change_requests WHERE status='pending'").fetchone()[0]}
        settings = load_maker_checker(conn)
    if q:
        ql = q.lower()
        items = [i for i in items if ql in f"{i['title']} {i['summary']} {i.get('requested_by', '')} {i.get('decided_by', '')} {i['kind_label']}".lower()]
    tz = _wib_tz()
    if date_from and _valid_date_text(date_from):
        start = datetime.strptime(date_from, "%Y-%m-%d").replace(tzinfo=tz).astimezone(timezone.utc).isoformat()
        items = [i for i in items if i["created_at"] >= start]
    if date_to and _valid_date_text(date_to):
        end = (datetime.strptime(date_to, "%Y-%m-%d") + timedelta(days=1)).replace(tzinfo=tz).astimezone(timezone.utc).isoformat()
        items = [i for i in items if i["created_at"] < end]
    items.sort(key=lambda i: i["created_at"], reverse=True)
    total = len(items)
    return {"items": items[(page - 1) * limit: page * limit], "total": total, "page": page, "pages": max(1, math.ceil(total / limit)),
            "pending": counts, "settings": settings, "kind_labels": {"registration": "Pendaftaran akun", "blacklist": "Karyawan Blacklist", **CHANGE_KIND_LABELS},
            "expire_days": {"registration": REGISTRATION_EXPIRE_DAYS, "change": CHANGE_REQUEST_EXPIRE_DAYS}}


@router.post("/api/v1/approvals/requests/{request_id}/decide", dependencies=[Depends(auth)])
def decide_change_request(request_id: str, payload: dict[str, Any], request: Request = None):
    actor = principal_of(request) or {}
    decision = str(payload.get("decision") or "")
    if decision not in ("approve", "reject"):
        raise HTTPException(status_code=400, detail="Keputusan harus approve atau reject.")
    # V59: menerapkan impor ZIP PKHL bisa lama → dijalankan sebagai job dengan progres X/N (pemeriksaan hak tetap di depan).
    if decision == "approve":
        with db() as conn:
            r0 = conn.execute("SELECT * FROM change_requests WHERE id=?", (request_id,)).fetchone()
        if r0 and r0["kind"] == "bulk_import" and _json_dict(r0["payload_json"]).get("scope") == "pkhl_zip":
            _decide_change_core(request_id, payload, actor, request, check_only=True)

            def work(p: Any) -> dict[str, Any]:
                tok = _PKHL_PROGRESS.set(p)
                try:
                    out = _decide_change_core(request_id, payload, actor, request)
                finally:
                    _PKHL_PROGRESS.reset(tok)
                return out.get("result") or {}
            return {"ok": True, "decision": decision, **start_job("pkhl_zip_apply", actor, work)}
    out = _decide_change_core(request_id, payload, actor, request)
    if decision == "reject":
        _discard_for_request(request_id)
    return out


@router.post("/api/v1/approvals/requests/{request_id}/cancel", dependencies=[Depends(auth)])
def cancel_change_request(request_id: str, request: Request = None):
    actor = principal_of(request) or {}
    with db() as conn:
        r = conn.execute("SELECT * FROM change_requests WHERE id=?", (request_id,)).fetchone()
        if not r or r["requested_by_id"] != actor.get("id"):
            raise HTTPException(status_code=404, detail="Permintaan tidak ditemukan.")
        if r["status"] != "pending":
            raise HTTPException(status_code=409, detail="Permintaan ini sudah diputuskan.")
        conn.execute("UPDATE change_requests SET status='cancelled', decided_at=?, decided_by=?, decision_note='Dibatalkan pengaju' WHERE id=?",
                     (utc_now(), actor.get("username", ""), request_id))
        write_audit(conn, actor, "change_cancelled", {"kind": r["kind"], "target": r["target_label"]}, "change_request", request_id)
    _discard_for_request(request_id)
    return {"ok": True}


@router.get("/api/v1/approvals/settings", dependencies=[Depends(auth)])
def get_approval_settings():
    with db() as conn:
        return {"settings": load_maker_checker(conn), "labels": CHANGE_KIND_LABELS}


@router.put("/api/v1/approvals/settings", dependencies=[Depends(auth)])
def put_approval_settings(payload: dict[str, Any], request: Request = None):
    raw = (payload or {}).get("settings")
    if not isinstance(raw, dict):
        raise HTTPException(status_code=400, detail="settings harus berupa objek.")
    with db() as conn:
        before = load_maker_checker(conn)
        new = {k: bool(raw.get(k, before[k])) for k in CHANGE_KIND_LABELS}
        conn.execute("INSERT INTO app_meta(key,value,updated_at) VALUES('maker_checker',?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at",
                     (json.dumps(new), utc_now()))
        changes = {CHANGE_KIND_LABELS[k]: [before[k], new[k]] for k in new if before[k] != new[k]}
        write_audit(conn, principal_of(request), "approval_settings_changed", changes or "tanpa perubahan")
        others = [u for u in users_with_access(conn, "approvals", "edit", exclude=(principal_of(request) or {}).get("id", ""))]
        if changes:
            notify_users(conn, others, "Pengaturan persetujuan dua orang diubah", "; ".join(f"{k}: {'aktif' if v[1] else 'mati'}" for k, v in changes.items()),
                         "settings:approvals", "security")
    return {"ok": True, "settings": new}
