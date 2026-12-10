"""Registri invoice: nomor urut, status kirim/bayar, piutang."""
from __future__ import annotations

from datetime import date as date_cls
from typing import Any

from fastapi import HTTPException

from app.core import dbcompat as dbapi
from app.core.database import db
from app.domains.auth.service import _wib_today, actor_sites, has_access, require_access
from app.domains.backup.service import _meta_get
from app.domains.projects.alerts import MODULE_TAB

# ===========================================================================
# V57 — Registri invoice: nomor urut otomatis, status kirim/bayar, piutang per klien
# ===========================================================================
INVOICE_SETTINGS_DEFAULT = {"pattern": "INV/{SEQ4}/SIG/{BULAN_ROMAWI}/{TAHUN}", "next_seq": 1, "due_days": 30}


def init_db_v57d() -> None:
    with db() as conn:
        cols = {r["name"] for r in conn.execute("PRAGMA table_info(invoices)").fetchall()}
        if "part" not in cols:
            conn.execute("ALTER TABLE invoices ADD COLUMN part TEXT NOT NULL DEFAULT ''")


def _inv_settings(conn: dbapi.Connection) -> dict[str, Any]:
    return {**INVOICE_SETTINGS_DEFAULT, **(_meta_get(conn, "invoice_settings", {}) or {})}


def _inv_public(r: Any, today: str) -> dict[str, Any]:
    d = dict(r)
    if d["is_void"]:
        d["state"] = "void"
    elif d["status"] == "paid":
        d["state"] = "paid"
    elif d["status"] == "sent" and d["due_date"] and d["due_date"] < today:
        d["state"] = "overdue"
    else:
        d["state"] = d["status"]
    d["outstanding"] = 0 if d["state"] in ("paid", "void") else round(max(0.0, (d["amount"] or 0) - (d["paid_amount"] or 0)), 2)
    d["days_overdue"] = (date_cls.fromisoformat(today) - date_cls.fromisoformat(d["due_date"])).days if d["state"] == "overdue" else 0
    return d


def _inv_access(actor: dict[str, Any], module: str, need: str = "view") -> None:
    if module not in MODULE_TAB:
        raise HTTPException(status_code=400, detail="Modul tidak dikenal.")
    require_access(actor, MODULE_TAB[module], need)

def _alerts_step_invoices(data: dict[str, Any], actor: dict[str, Any], site: str | None = None) -> dict[str, Any]:
    """Langkah peringatan: invoice terkirim yang lewat jatuh tempo."""
    mods = [m for m in MODULE_TAB if has_access(actor, MODULE_TAB[m])]
    if not mods:
        return data
    today = _wib_today(); sites = actor_sites(actor)
    with db() as conn:
        rows = [_inv_public(r, today) for r in conn.execute(
            f"SELECT * FROM invoices WHERE is_void=0 AND status='sent' AND module IN ({','.join('?' * len(mods))})", mods).fetchall()]
    over = [r for r in rows if r["state"] == "overdue" and (sites is None or str(r["site"]).strip().casefold() in sites) and (not site or r["site"] == site)]
    for r in over:
        data["items"].append({"menu": "inv", "module": r["module"], "employee_id": "", "employee_name": f"{r['number']} · {r['client'] or r['project_name']}",
                              "site_name": r["site"], "doc": r["period"], "end": r["due_date"], "days_left": -r["days_overdue"], "level": "red",
                              "issues": [{"key": "invoice_overdue", "level": "red", "label": f"Invoice telat dibayar {r['days_overdue']} hari · sisa Rp {r['outstanding']:,.0f}".replace(",", ".")}]})
    if over:
        data["attention"].insert(0, {"key": "invoice_overdue", "level": "red", "count": len(over), "title": f"{len(over)} invoice telat dibayar",
                                     "hint": "Tagih klien dan catat pembayaran di menu Invoice & Piutang", "go": "invoices"})
        rank = {"red": 0, "amber": 1, "violet": 2, "blue": 3}
        data["items"].sort(key=lambda x: (rank.get(x["level"], 9), x["days_left"] if x["days_left"] is not None else 99999, str(x["employee_name"]).casefold()))
        data["counts"] = {lvl: sum(1 for x in data["items"] if x["level"] == lvl) for lvl in rank}
        data["total"] = len(data["items"])
    return data
