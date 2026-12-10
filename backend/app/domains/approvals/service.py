"""Persetujuan dua orang (maker-checker) dan kotak masuk persetujuan terpadu."""
from __future__ import annotations

import json
import uuid
from typing import Any, Callable

from fastapi import HTTPException
from fastapi.responses import JSONResponse

from app.core import dbcompat as dbapi
from app.core.database import db, utc_now
from app.domains.auth.service import (
    MENU_LABELS,
    ROLE_RELATION_OFFICER,
    _clean_access_matrix,
    _json_dict,
    deny,
    has_access,
    write_audit,
)
from app.domains.bpjs.service import apply_bpjs_import
from app.domains.documents.bulk_import import apply_doc_import
from app.domains.employees.bulk_import import apply_employee_import
from app.domains.employees.profile import mask_field
from app.domains.employees.service import _apply_employee_changes
from app.domains.notifications.service import notify_users, users_with_access
from app.domains.registration.service import expire_stale_requests
from app.domains.users.service import _apply_role_access

# ---------------------------------------------------------------------------
# V54 — Persetujuan dua orang (maker-checker), kotak masuk persetujuan terpadu, notifikasi
# ---------------------------------------------------------------------------
CHANGE_KIND_LABELS = {
    "employee_change": "Ganti NIK / rekening karyawan",
    "blacklist_set": "Ubah status Blacklist",
    "bulk_import": "Impor massal",
    "export_full": "Ekspor data penting tanpa samaran",
    "role_access": "Ubah hak akses peran",
}
MAKER_CHECKER_DEFAULTS = {k: True for k in CHANGE_KIND_LABELS}
IMPORT_SCOPE_MENU = {"employees": "employees", "bpjs": "bpjs", "pkwt": "pkwt", "pkhl": "pkhl"}


def load_maker_checker(conn: dbapi.Connection) -> dict[str, bool]:
    row = conn.execute("SELECT value FROM app_meta WHERE key='maker_checker'").fetchone()
    data = _json_dict(row["value"]) if row else {}
    return {k: bool(data.get(k, v)) for k, v in MAKER_CHECKER_DEFAULTS.items()}


def change_menus(kind: str, payload: dict[str, Any]) -> tuple[str, ...]:
    """Menu yang wajib punya akses Edit bagi penyetuju (selain menu Persetujuan)."""
    if kind == "employee_change":
        return ("employees",)
    if kind == "blacklist_set":
        return ("blacklist",)
    if kind == "bulk_import":
        return (IMPORT_SCOPE_MENU.get(str(payload.get("scope")), "employees"),)
    if kind == "export_full":
        return ("sensitive",)
    if kind == "role_access":
        return ("users",)
    return ()


def eligible_approvers(conn: dbapi.Connection, kind: str, payload: dict[str, Any], requester_id: str) -> list[str]:
    ids = set(users_with_access(conn, ("approvals",) + change_menus(kind, payload), "edit", exclude=requester_id))
    if kind == "role_access":
        # Hak akses: penyetuju wajib Relation Officer (akun kunci atau RO lain dengan akses Pengguna: Edit).
        ro = {r["id"] for r in conn.execute("SELECT id FROM users WHERE role=? AND is_active=1", (ROLE_RELATION_OFFICER,)).fetchall()}
        ids &= ro
    return sorted(ids)


# Domain lain dapat mendaftarkan penerap perubahan sendiri (mis. impor ZIP PKHL).
# Handler mengembalikan None bila permintaan bukan miliknya.
CHANGE_HANDLERS: list[Callable[..., dict[str, Any] | None]] = []


def _run_change(conn: dbapi.Connection, actor: dict[str, Any] | None, kind: str, target_id: str, payload: dict[str, Any], note: str = "") -> dict[str, Any]:
    for handler in CHANGE_HANDLERS:
        handled = handler(conn, actor, kind, target_id, payload, note)
        if handled is not None:
            return handled
    if kind == "employee_change":
        row = _apply_employee_changes(conn, actor, payload["employee_id"], payload["changes"], note or "Perubahan disetujui", "sensitive_change")
        return {"employee": row["employee_name"]}
    if kind == "blacklist_set":
        row = _apply_employee_changes(conn, actor, payload["employee_id"], {"employment_status": payload["employment_status"],
                                      "status_note": payload.get("status_note", "")}, note or "Perubahan status disetujui", "status_change")
        return {"employee": row["employee_name"], "status": row["employment_status"]}
    if kind == "bulk_import":
        scope, filename, records = payload["scope"], payload.get("filename", "impor.xlsx"), payload.get("records") or []
        if scope == "bpjs":
            return apply_bpjs_import(conn, actor, records, filename)
        if scope in ("pkwt", "pkhl"):
            return apply_doc_import(conn, scope, actor, records, filename)
        if scope == "employees":
            return {k: v for k, v in apply_employee_import(conn, actor, records, filename).items() if k in
                    ("created", "updated", "unchanged", "skipped", "blacklist_held", "conflict_total")}
        raise HTTPException(status_code=400, detail="Jenis impor tidak dikenal.")
    if kind == "export_full":
        return {"download_ready": True}
    if kind == "role_access":
        return {"changes": _apply_role_access(conn, _clean_access_matrix(payload.get("matrix")), actor, note)}
    raise HTTPException(status_code=400, detail="Jenis permintaan tidak dikenal.")


def submit_change_request(conn: dbapi.Connection, actor: dict[str, Any] | None, kind: str, target_id: str, target_label: str,
                          summary: str, payload: dict[str, Any]) -> dict[str, Any]:
    """Ajukan perubahan berisiko. Bila persetujuan dua orang mati, atau tidak ada penyetuju lain yang memenuhi syarat,
    perubahan langsung diterapkan dengan catatan di Log Aktivitas (agar pekerjaan tidak macet)."""
    actor = actor or {}
    req_id = str(uuid.uuid4())
    enabled = load_maker_checker(conn).get(kind, True)
    approvers = eligible_approvers(conn, kind, payload, actor.get("id", "")) if enabled else []
    base = {"id": req_id, "kind": kind, "kind_label": CHANGE_KIND_LABELS.get(kind, kind), "summary": summary, "target_label": target_label}
    if not enabled or not approvers:
        reason = "persetujuan dua orang dimatikan" if not enabled else "tidak ada penyetuju lain yang memenuhi syarat"
        result = _run_change(conn, actor, kind, target_id, payload, f"Langsung diterapkan: {reason}")
        conn.execute("""INSERT INTO change_requests(id,kind,target_id,target_label,summary,payload_json,status,requested_by,requested_by_id,
            created_at,decided_at,decided_by,decision_note,result_json) VALUES(?,?,?,?,?,?,'approved',?,?,?,?,?,?,?)""",
                     (req_id, kind, target_id, target_label, summary, json.dumps(payload, ensure_ascii=False, default=str), actor.get("username", ""),
                      actor.get("id", ""), utc_now(), utc_now(), "sistem", f"Langsung diterapkan: {reason}", json.dumps(result, ensure_ascii=False, default=str)))
        write_audit(conn, actor, "change_applied_direct", {"kind": kind, "summary": summary, "reason": reason}, "change_request", req_id)
        return {**base, "applied": True, "pending": False, "result": result, "note": reason}
    conn.execute("""INSERT INTO change_requests(id,kind,target_id,target_label,summary,payload_json,status,requested_by,requested_by_id,created_at)
        VALUES(?,?,?,?,?,?,'pending',?,?,?)""", (req_id, kind, target_id, target_label, summary, json.dumps(payload, ensure_ascii=False, default=str),
                                                actor.get("username", ""), actor.get("id", ""), utc_now()))
    write_audit(conn, actor, "change_requested", {"kind": kind, "target": target_label, "summary": summary, "approvers": len(approvers)},
                "change_request", req_id)
    notify_users(conn, approvers, f"Menunggu persetujuan: {CHANGE_KIND_LABELS.get(kind, kind)}",
                 f"{actor.get('display_name') or actor.get('username')} mengajukan: {target_label} — {summary}", "settings:approvals", "approval", email=True)
    return {**base, "applied": False, "pending": True, "approvers": len(approvers)}


def _change_payload(req: dict[str, Any], extra: dict[str, Any] | None = None) -> dict[str, Any]:
    """V59: isi balasan _change_response sebagai dict (dipakai hasil job); pending → status 202 di endpoint."""
    r = _change_response(req, extra)
    return json.loads(r.body) if isinstance(r, JSONResponse) else r


def _payload_response(out: Any) -> Any:
    return JSONResponse(status_code=202, content=out) if isinstance(out, dict) and out.get("pending") else out


def _change_response(req: dict[str, Any], extra: dict[str, Any] | None = None) -> Any:
    extra = extra or {}
    if req.get("pending"):
        return JSONResponse(status_code=202, content={"ok": True, "pending": True, "request_id": req["id"], "kind": req["kind"],
                                                      "message": f"Menunggu persetujuan orang kedua ({req['approvers']} penyetuju dapat memutuskan).", **extra})
    result = req.get("result") or {}
    return {"ok": True, "pending": False, "applied": True, "request_id": req["id"], "note": req.get("note", ""),
            **(result if isinstance(result, dict) else {"result": result}), **extra}


def _pending_approval_count(conn: dbapi.Connection, actor: dict[str, Any] | None) -> int:
    expire_stale_requests(conn)
    n = conn.execute("SELECT COUNT(*) FROM account_requests WHERE status='pending'").fetchone()[0]
    n += conn.execute("SELECT COUNT(*) FROM change_requests WHERE status='pending'").fetchone()[0]
    if has_access(actor, ("blacklist", "approvals"), "view"):
        n += conn.execute("SELECT COUNT(*) FROM employee_reviews WHERE status='pending'").fetchone()[0]
    return n


def _change_item(r: Any, actor: dict[str, Any] | None) -> dict[str, Any]:
    payload = _json_dict(r["payload_json"])
    preview: dict[str, Any] = {}
    if r["kind"] == "employee_change":
        preview = {"fields": sorted(payload.get("changes", {})), "before": payload.get("before", {}),
                   "after": {k: mask_field(k, v) if k in ("nik", "bank_account_number") else v for k, v in payload.get("changes", {}).items()}}
    elif r["kind"] == "blacklist_set":
        preview = {"status": payload.get("employment_status"), "note": payload.get("status_note", "")}
    elif r["kind"] == "bulk_import":
        preview = {"scope": payload.get("scope"), "filename": payload.get("filename"), "rows": len(payload.get("records") or [])}
    elif r["kind"] == "export_full":
        preview = {"scope": payload.get("scope"), "rows": len(payload.get("ids") or []), "format": payload.get("format")}
    elif r["kind"] == "role_access":
        preview = {"summary": r["summary"]}
    can_decide = (r["status"] == "pending" and r["requested_by_id"] != (actor or {}).get("id")
                  and has_access(actor, ("approvals",), "edit") and all(has_access(actor, m, "edit") for m in change_menus(r["kind"], payload))
                  and (r["kind"] != "role_access" or (actor or {}).get("role") == ROLE_RELATION_OFFICER or (actor or {}).get("is_owner")))
    return {"type": "change", "id": r["id"], "kind": r["kind"], "kind_label": CHANGE_KIND_LABELS.get(r["kind"], r["kind"]),
            "title": r["target_label"], "summary": r["summary"], "status": r["status"], "requested_by": r["requested_by"],
            "created_at": r["created_at"], "decided_at": r["decided_at"], "decided_by": r["decided_by"], "decision_note": r["decision_note"],
            "preview": preview, "result": _json_dict(r["result_json"]), "can_decide": can_decide,
            "mine": r["requested_by_id"] == (actor or {}).get("id"), "downloads": r["downloads"]}


def _decide_change_core(request_id: str, payload: dict[str, Any], actor: dict[str, Any], request: Any, check_only: bool = False) -> dict[str, Any]:
    decision = str(payload.get("decision") or "")
    note = str(payload.get("note") or "").strip()[:300]
    with db() as conn:
        r = conn.execute("SELECT * FROM change_requests WHERE id=?", (request_id,)).fetchone()
        if not r:
            raise HTTPException(status_code=404, detail="Permintaan tidak ditemukan.")
        if r["status"] != "pending":
            raise HTTPException(status_code=409, detail="Permintaan ini sudah diputuskan.")
        if r["requested_by_id"] == actor.get("id"):
            raise deny(actor, request, "Pengaju tidak dapat menyetujui permintaannya sendiri.")
        payload_data = _json_dict(r["payload_json"])
        for m in change_menus(r["kind"], payload_data):
            if not has_access(actor, m, "edit"):
                raise deny(actor, request, f"Untuk memutuskan permintaan ini Anda perlu akses Edit {MENU_LABELS.get(m, m)}.")
        if r["kind"] == "role_access" and not (actor.get("is_owner") or actor.get("role") == ROLE_RELATION_OFFICER):
            raise deny(actor, request, "Perubahan hak akses hanya dapat disetujui Relation Officer.")
        if check_only:
            return {}
        result: dict[str, Any] = {}
        if decision == "approve":
            requester = conn.execute("SELECT * FROM users WHERE id=?", (r["requested_by_id"],)).fetchone()
            who = {**actor, "approved_for": r["requested_by"]}
            result = _run_change(conn, who, r["kind"], r["target_id"], payload_data, f"Diajukan {r['requested_by']}, disetujui {actor.get('username')}" + (f": {note}" if note else ""))
            if r["kind"] == "export_full" and not requester:
                raise HTTPException(status_code=409, detail="Akun pengaju sudah tidak ada.")
        conn.execute("UPDATE change_requests SET status=?, decided_at=?, decided_by=?, decision_note=?, result_json=? WHERE id=?",
                     ("approved" if decision == "approve" else "rejected", utc_now(), actor.get("username", ""), note,
                      json.dumps(result, ensure_ascii=False, default=str), request_id))
        write_audit(conn, actor, "change_" + ("approved" if decision == "approve" else "rejected"),
                    {"kind": r["kind"], "target": r["target_label"], "requested_by": r["requested_by"], "note": note}, "change_request", request_id)
        link = "export:" + request_id if r["kind"] == "export_full" and decision == "approve" else "settings:approvals"
        notify_users(conn, [r["requested_by_id"]], f"Permintaan {'disetujui' if decision == 'approve' else 'ditolak'}: {CHANGE_KIND_LABELS.get(r['kind'], r['kind'])}",
                     f"{r['target_label']} — {r['summary']}" + (f" · Catatan: {note}" if note else "") +
                     (" · Unduh dalam 24 jam dari Persetujuan." if link.startswith("export:") else ""), link, "approval", email=True)
    return {"ok": True, "decision": decision, "result": result}
