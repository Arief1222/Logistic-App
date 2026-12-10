"""Peringatan proyek Gateway/SCM dan pengecekan nama ke Master Data."""
from __future__ import annotations

import calendar
import json
import re
from typing import Any

from app.core import dbcompat as dbapi
from app.core.config import DATA_DIR
from app.core.database import db
from app.domains.auth.service import _wib_today, actor_sites, has_access
from app.domains.documents.common import _days_left


# ===========================================================================
# V57 — Peringatan modul GW/SCM, cek nama ke Master Data, gambar absensi SCM di server
# ===========================================================================
def init_db_v57b() -> None:
    with db() as conn:
        conn.execute("""CREATE TABLE IF NOT EXISTS invoices (
            id TEXT PRIMARY KEY, module TEXT NOT NULL, project_key TEXT NOT NULL, project_name TEXT NOT NULL DEFAULT '',
            site TEXT NOT NULL DEFAULT '', period TEXT NOT NULL DEFAULT '', number TEXT NOT NULL DEFAULT '', seq INTEGER NOT NULL DEFAULT 0,
            client TEXT NOT NULL DEFAULT '', amount REAL NOT NULL DEFAULT 0, issued_at TEXT NOT NULL DEFAULT '', due_date TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL DEFAULT 'draft', sent_at TEXT NOT NULL DEFAULT '', paid_at TEXT NOT NULL DEFAULT '', paid_amount REAL NOT NULL DEFAULT 0,
            note TEXT NOT NULL DEFAULT '', created_by TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
            is_void INTEGER NOT NULL DEFAULT 0)""")
        conn.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_invoices_number ON invoices(number) WHERE number<>'' AND is_void=0")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_invoices_proj ON invoices(module, project_key, period)")
        conn.execute("""CREATE TABLE IF NOT EXISTS module_files (
            module TEXT NOT NULL, id TEXT NOT NULL, pid TEXT NOT NULL DEFAULT '', size_bytes INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY(module, id))""")
MODULE_FILES_DIR = DATA_DIR / "module-files"
MODULE_TAB = {"absensi": "salaryModule", "jnt": "jntModule"}
MODULE_SHORT = {"absensi": "gw", "jnt": "scm"}


def _norm_person(v: Any) -> str:
    return re.sub(r"[^a-z]", "", str(v or "").casefold())


def module_alert_items(conn: dbapi.Connection, actor: dict[str, Any], site: str | None = None) -> list[dict[str, Any]]:
    """Proyek GW/SCM yang perlu ditindaklanjuti, dari ringkasan yang dikirim modul + registri invoice."""
    try:
        row = conn.execute("SELECT value FROM app_meta WHERE key='module_summary'").fetchone()
        ms = json.loads(row["value"]) if row else {}
    except Exception:
        ms = {}
    sites = actor_sites(actor)
    today = _wib_today()
    issued = {(r["module"], r["project_key"], r["period"]) for r in
              conn.execute("SELECT module, project_key, period FROM invoices WHERE is_void=0 AND number<>''").fetchall()}
    out = []
    for module, bucket in (ms or {}).items():
        if module not in MODULE_TAB or not has_access(actor, MODULE_TAB[module]) or not isinstance(bucket, dict):
            continue
        for key, it in bucket.items():
            if it.get("archived"):
                continue
            st = it.get("site") or it.get("group") or ""
            if sites is not None and str(st).strip().casefold() not in sites:
                continue
            if site and str(st) != site:
                continue
            issues = []
            if it.get("days_missing"):
                issues.append({"key": "days_missing", "level": "amber", "label": f"{int(it['days_missing'])} hari kerja belum ada absensi"})
            if it.get("rek_bad"):
                issues.append({"key": "rek_bad", "level": "amber", "label": f"{int(it['rek_bad'])} rekening belum lengkap / bank tidak diterima"})
            if it.get("unknown_names"):
                issues.append({"key": "unknown_names", "level": "violet", "label": f"{int(it['unknown_names'])} nama tidak ada di Master Data"})
            end = it.get("end") or ""
            if not end and re.fullmatch(r"\d{4}-\d{2}", it.get("period") or ""):
                y, m = map(int, it["period"].split("-"))
                end = f"{y:04d}-{m:02d}-{calendar.monthrange(y, m)[1]:02d}"
            ended = bool(end and end < today)
            if ended and (it.get("tagihan") or 0) > 0 and not it.get("inv_no") and (module, key, it.get("period", "")) not in issued:
                issues.append({"key": "invoice_missing", "level": "red", "label": "Periode selesai, invoice belum dibuat"})
            if not issues:
                continue
            out.append({"menu": MODULE_SHORT[module], "module": module, "project_key": key, "employee_id": "", "employee_name": it.get("name") or key,
                        "site_name": st, "doc": it.get("period", ""), "end": end, "days_left": _days_left(end) if end else None,
                        "issues": issues, "updated_at": it.get("updated_at", "")})
    return out


def _alerts_step_projects(data: dict[str, Any], actor: dict[str, Any], site: str | None = None) -> dict[str, Any]:
    """Langkah peringatan: proyek GW/SCM (hari kosong, rekening, nama di luar Master Data, invoice belum dibuat)."""
    with db() as conn:
        mod = module_alert_items(conn, actor, site)
    rank = {"red": 0, "amber": 1, "violet": 2, "blue": 3}
    for it in mod:
        it["level"] = min((x["level"] for x in it["issues"]), key=lambda l: rank.get(l, 9))
    labels = {"days_missing": "proyek dengan hari kerja belum ada absensi", "rek_bad": "proyek dengan rekening bermasalah",
              "unknown_names": "proyek dengan nama di absensi yang tidak ada di Master Data", "invoice_missing": "proyek yang periodenya selesai tetapi invoice belum dibuat"}
    hints = {"days_missing": "Unggah / isi absensi di modul", "rek_bad": "Lengkapi rekening di tab Gaji/Payroll modul",
             "unknown_names": "Sinkronkan atau tambahkan karyawan ke Master Data", "invoice_missing": "Buat invoice di modul lalu daftarkan nomornya"}
    for module in ("absensi", "jnt"):
        for k, lvl in (("invoice_missing", "red"), ("days_missing", "amber"), ("rek_bad", "amber"), ("unknown_names", "violet")):
            n = sum(1 for it in mod if it["module"] == module and any(i["key"] == k for i in it["issues"]))
            if n:
                data["attention"].append({"key": f"{MODULE_SHORT[module]}_{k}", "level": lvl, "count": n,
                                          "title": f"{n} {labels[k]} ({'Gateway' if module == 'absensi' else 'SCM'})", "hint": hints[k],
                                          "go": MODULE_TAB[module]})
    items = data["items"] + mod
    items.sort(key=lambda x: (rank.get(x["level"], 9), x["days_left"] if x["days_left"] is not None else 99999, str(x["employee_name"]).casefold()))
    data["attention"].sort(key=lambda a: (rank.get(a["level"], 9), -a["count"]))
    data["items"] = items[:3000]
    data["total"] = len(items)
    data["counts"] = {lvl: sum(1 for x in items if x["level"] == lvl) for lvl in rank}
    data["sites"] = sorted({x["site_name"] for x in items if x["site_name"]}, key=str.casefold)
    return data
