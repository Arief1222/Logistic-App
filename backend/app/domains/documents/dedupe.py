"""Dokumen ganda, baca per dokumen, dan ubah dokumen PKHL."""
from __future__ import annotations

from typing import Any

from fastapi import Request

from app.core import dbcompat as dbapi
from app.core.database import db, utc_now
from app.domains.auth.service import principal_of, site_allowed, write_audit
from app.domains.employees.records import PKHL_PURGE_DAYS, _doc_cols, _num_key, record_history


# ---------------------------------------------------------------------------
# V56 — dokumen ganda, baca per dokumen, ubah dokumen PKHL
# ---------------------------------------------------------------------------
def _duplicate_groups(conn: dbapi.Connection, scope: str, actor: dict[str, Any] | None = None) -> list[list[dict[str, Any]]]:
    """Kelompok dokumen milik karyawan yang sama yang menunjuk file sama (ID Drive / PDF identik) atau bernomor sama."""
    table, cs, ce = _doc_cols(scope)
    rows = [dict(r) for r in conn.execute(f"""SELECT d.*, e.employee_name, e.site_name FROM {table} d JOIN employees e ON e.id=d.employee_id
            WHERE d.is_deleted=0 ORDER BY d.created_at""").fetchall()]
    if actor is not None:
        rows = [r for r in rows if site_allowed(actor, r["site_name"])]
    by_emp: dict[str, list[dict[str, Any]]] = {}
    for r in rows:
        by_emp.setdefault(r["employee_id"], []).append(r)
    groups = []
    for docs in by_emp.values():
        if len(docs) < 2:
            continue
        parent = list(range(len(docs)))
        def find(i: int) -> int:
            while parent[i] != i:
                parent[i] = parent[parent[i]]; i = parent[i]
            return i
        seen: dict[str, int] = {}
        for i, d in enumerate(docs):
            for k in (("k:" + d["link_key"]) if d.get("link_key") else "", ("s:" + d["sha256"]) if d.get("sha256") else "",
                      ("n:" + _num_key(d["contract_number"])) if _num_key(d["contract_number"]) else ""):
                if not k:
                    continue
                if k in seen:
                    parent[find(i)] = find(seen[k])
                else:
                    seen[k] = i
        bucket: dict[int, list[dict[str, Any]]] = {}
        for i, d in enumerate(docs):
            bucket.setdefault(find(i), []).append(d)
        groups.extend(g for g in bucket.values() if len(g) > 1)
    return groups


def _duplicate_index(conn: dbapi.Connection, scope: str) -> dict[str, str]:
    """id dokumen ganda yang KOSONG tanggalnya → id dokumen pasangannya yang bertanggal (untuk dilewati saat isi tanggal)."""
    _, cs, ce = _doc_cols(scope)
    out: dict[str, str] = {}
    for g in _duplicate_groups(conn, scope):
        dated = [d for d in g if d[cs] and d[ce]]
        if dated:
            for d in g:
                if not (d[cs] and d[ce]):
                    out[d["id"]] = dated[0]["id"]
    return out


def _dedupe_plan(conn: dbapi.Connection, scope: str, actor: dict[str, Any]) -> list[dict[str, Any]]:
    _, cs, ce = _doc_cols(scope)
    plans = []
    for g in _duplicate_groups(conn, scope, actor):
        periods = {(d[cs], d[ce]) for d in g if d[cs] or d[ce]}
        numbers = {_num_key(d["contract_number"]) for d in g if d["contract_number"]}
        keeper = max(g, key=lambda d: (bool(d[cs] and d[ce]), bool(d["contract_number"]), bool(d["link_url"] or d["stored_name"]), d["updated_at"]))
        others = [d for d in g if d["id"] != keeper["id"]]
        fill = {}
        for col in ("contract_number", cs, ce):
            if not keeper[col]:
                v = next((d[col] for d in others if d[col]), "")
                if v:
                    fill[col] = v
        item = {"keeper_id": keeper["id"], "employee_id": keeper["employee_id"], "employee_name": keeper["employee_name"],
                "site_name": keeper["site_name"], "keep": {"number": keeper["contract_number"], "start": keeper[cs], "end": keeper[ce],
                "link_url": keeper["link_url"], "file": keeper["original_name"]},
                "remove": [{"id": d["id"], "number": d["contract_number"], "start": d[cs], "end": d[ce], "link_url": d["link_url"],
                            "file": d["original_name"]} for d in others], "fill": fill}
        if len(periods) > 1 or len(numbers) > 1:
            item.update({"status": "conflict", "message": "Dokumen menunjuk file/nomor yang sama tetapi tanggal atau nomornya berbeda — periksa manual."})
        else:
            item.update({"status": "ok", "message": ""})
        plans.append(item)
    return plans


def _dedupe(scope: str, payload: dict[str, Any], request: Request) -> dict[str, Any]:
    actor = principal_of(request) or {}
    table, cs, ce = _doc_cols(scope)
    with db() as conn:
        plans = _dedupe_plan(conn, scope, actor)
        if payload.get("dry_run", True) is not False:
            return {"items": plans, "ready": sum(1 for p in plans if p["status"] == "ok")}
        wanted = set(payload.get("keeper_ids") or [])
        merged = removed = 0
        for p in plans:
            if p["status"] != "ok" or p["keeper_id"] not in wanted:
                continue
            if p["fill"]:
                conn.execute(f"UPDATE {table} SET {', '.join(f'{k}=?' for k in p['fill'])}, updated_at=? WHERE id=?",
                             [*p["fill"].values(), utc_now(), p["keeper_id"]])
            for d in p["remove"]:
                conn.execute(f"UPDATE {table} SET is_deleted=1, deleted_at=?, deleted_by=?, updated_at=? WHERE id=? AND is_deleted=0",
                             (utc_now(), actor.get("username", ""), utc_now(), d["id"]))
                removed += 1
            record_history(conn, p["employee_id"], actor, f"{scope}_duplicates_merged",
                           {"dokumen_ganda": [str(len(p["remove"]) + 1), "1"], **{k: ["", v] for k, v in p["fill"].items()}}, "Rapikan dokumen ganda")
            merged += 1
        write_audit(conn, actor, f"{scope}_duplicates_merged", {"groups": merged, "removed": removed})
    return {"ok": True, "merged": merged, "removed": removed, "restore_days": PKHL_PURGE_DAYS}
