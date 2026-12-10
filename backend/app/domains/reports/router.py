"""Endpoint HTTP domain reports. Logika ada di modul service domain ini."""
from __future__ import annotations

import calendar
import json
import re
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request

from app.core.database import db
from app.domains.auth.service import ENDPOINT_ACCESS, actor_sites, auth, has_access, principal_of, site_allowed, write_audit
from app.domains.bpjs.service import _employee_in_scope
from app.domains.projects.alerts import MODULE_TAB, _norm_person
from app.domains.reports.service import _months_back

router = APIRouter()

@router.get("/api/v1/reports/overview", dependencies=[Depends(auth)])
def reports_overview(months: int = 6, request: Request = None):
    """Rekap per site per bulan: biaya (upah) & tagihan Gateway+SCM, invoice dibayar, jumlah karyawan aktif + masuk/keluar."""
    actor = principal_of(request) or {}
    months = max(1, min(int(months or 6), 24))
    periods = _months_back(months)
    sites = actor_sites(actor)
    ok_site = lambda s: sites is None or str(s or "").strip().casefold() in sites
    out: dict[str, Any] = {"periods": periods, "money": None, "people": None}
    mods = [m for m in MODULE_TAB if has_access(actor, MODULE_TAB[m])]
    with db() as conn:
        if mods:
            rows = conn.execute(f"SELECT * FROM module_history WHERE period>=? AND module IN ({','.join('?' * len(mods))})", [periods[0], *mods]).fetchall()
            per: dict[tuple[str, str], dict[str, Any]] = {}
            for r in rows:
                if not ok_site(r["site"]) or r["period"] not in periods:
                    continue
                k = (r["site"] or "(tanpa site)", r["period"])
                d = per.setdefault(k, {"site": k[0], "period": k[1], "module": "Gateway" if r["module"] == "absensi" else "SCM", "upah": 0.0, "tagihan": 0.0, "hc": 0.0, "proyek": 0})
                d["upah"] += r["upah"] or 0; d["tagihan"] += r["tagihan"] or 0; d["hc"] += r["hc"] or 0; d["proyek"] += 1
            inv = conn.execute(f"SELECT period, site, SUM(amount) billed, SUM(CASE WHEN status='paid' THEN COALESCE(NULLIF(paid_amount,0),amount) ELSE paid_amount END) paid FROM invoices WHERE is_void=0 AND period>=? AND module IN ({','.join('?' * len(mods))}) GROUP BY period, site",
                               [periods[0], *mods]).fetchall()
            for r in inv:
                if not ok_site(r["site"]):
                    continue
                d = per.get((r["site"], r["period"]))
                if d is not None:
                    d["ditagih_invoice"] = r["billed"] or 0; d["dibayar"] = r["paid"] or 0
            out["money"] = {"rows": sorted(per.values(), key=lambda d: (d["site"].casefold(), d["period"])),
                            "totals": [{"period": p, "upah": sum(d["upah"] for d in per.values() if d["period"] == p),
                                        "tagihan": sum(d["tagihan"] for d in per.values() if d["period"] == p)} for p in periods]}
        if has_access(actor, "employees"):
            emps = [dict(r) for r in conn.execute("""SELECT site_name, employment_type, employment_status, join_date, created_at, status_changed_at
                FROM employees""").fetchall() if ok_site(r["site_name"])]
            people = []
            snaps = {(r["day"][:7], r["site"]): r for r in conn.execute("SELECT * FROM headcount_daily WHERE day>=? ORDER BY day", (periods[0] + "-01",)).fetchall()}
            site_names = sorted({(e["site_name"] or "(belum ditempatkan)") for e in emps}, key=str.casefold)
            for p in periods:
                y, m = map(int, p.split("-")); last = f"{p}-{calendar.monthrange(y, m)[1]:02d}"
                for st in site_names:
                    es = [e for e in emps if (e["site_name"] or "(belum ditempatkan)") == st]
                    start = lambda e: (e["join_date"] or str(e["created_at"] or "")[:10])
                    left = lambda e: e["employment_status"] in ("resign", "blacklist") and str(e["status_changed_at"] or "")[:10]
                    masuk = sum(1 for e in es if start(e)[:7] == p)
                    keluar = sum(1 for e in es if left(e) and str(e["status_changed_at"])[:7] == p)
                    snap = snaps.get((p, st))
                    aktif = snap["active"] if snap else sum(1 for e in es if start(e) and start(e) <= last and not (left(e) and str(e["status_changed_at"])[:10] <= last))
                    if aktif or masuk or keluar:
                        people.append({"site": st, "period": p, "aktif": aktif, "masuk": masuk, "keluar": keluar, "sumber": "snapshot" if snap else "perkiraan"})
            out["people"] = {"rows": people, "note": "Bulan tanpa catatan harian dihitung dari tanggal masuk/keluar dan site saat ini (perkiraan)."}
    return out


@router.post("/api/v1/shelter/module-bank-lookup", dependencies=[Depends(auth)])
def module_bank_lookup(payload: dict[str, Any], request: Request = None):
    """Rekening di Master Data untuk karyawan proyek (dicocokkan NIK, lalu nama+site). Butuh izin Data penting."""
    actor = principal_of(request) or {}
    if not has_access(actor, "sensitive", "view"):
        raise HTTPException(status_code=403, detail="Butuh izin Data penting untuk melihat rekening di Master Data.")
    people = [p for p in (payload.get("people") or []) if isinstance(p, dict)][:3000]
    out = []
    with db() as conn:
        rows = [dict(r) for r in conn.execute("""SELECT id, employee_name, nik, site_name, bank_name, bank_account_number, bank_account_holder, updated_at
            FROM employees""").fetchall() if site_allowed(actor, r["site_name"])]
        by_nik = {r["nik"]: r for r in rows if r["nik"]}
        by_name: dict[tuple[str, str], Any] = {}
        for r in rows:
            by_name.setdefault((_norm_person(r["employee_name"]), str(r["site_name"] or "").casefold()), r)
            by_name.setdefault((_norm_person(r["employee_name"]), ""), r)
        for p in people:
            nik = re.sub(r"\D", "", str(p.get("nik") or ""))
            r = by_nik.get(nik) if len(nik) == 16 else None
            r = r or by_name.get((_norm_person(p.get("name")), str(p.get("site") or "").casefold())) or by_name.get((_norm_person(p.get("name")), ""))
            if r:
                out.append({"key": p.get("key"), "employee_id": r["id"], "bank": r["bank_name"], "rek": r["bank_account_number"],
                            "pemilik": r["bank_account_holder"], "updated_at": r["updated_at"]})
        write_audit(conn, actor, "module_bank_lookup", {"count": len(out)})
    return {"items": out}


@router.get("/api/v1/shelter/employees/{employee_id}/placements", dependencies=[Depends(auth)])
def employee_placements(employee_id: str, request: Request = None):
    """Riwayat penempatan site (dari riwayat perubahan karyawan)."""
    actor = principal_of(request) or {}
    with db() as conn:
        emp = _employee_in_scope(conn, actor, employee_id)
        hist = conn.execute("SELECT at, username, action, changes_json, note FROM employee_history WHERE employee_id=? ORDER BY at", (employee_id,)).fetchall()
    moves = []
    for h in hist:
        try:
            ch = json.loads(h["changes_json"] or "{}")
        except ValueError:
            ch = {}
        v = ch.get("site_name") or ch.get("site")
        if isinstance(v, list) and len(v) == 2 and v[0] != v[1]:
            moves.append({"at": h["at"], "from": v[0] or "", "to": v[1] or "", "by": h["username"], "note": h["note"]})
    first_site = moves[0]["from"] if moves else (emp["site_name"] or "")
    start = emp["join_date"] or str(emp["created_at"] or "")[:10]
    periods = []
    cur_site, cur_from = first_site, start
    for mv in moves:
        if not cur_site:  # penempatan pertama (site awal kosong): dihitung sejak tanggal masuk
            cur_site = mv["to"]
            continue
        periods.append({"site": cur_site, "from": cur_from, "to": mv["at"][:10]})
        cur_site, cur_from = mv["to"], mv["at"][:10]
    if cur_site:
        periods.append({"site": cur_site, "from": cur_from, "to": "", "current": True})
    return {"employee": {"id": emp["id"], "employee_name": emp["employee_name"]}, "periods": periods, "moves": moves}


ENDPOINT_ACCESS.update({"reports_overview": ("overview", "view"), "module_bank_lookup": (("salaryModule", "jntModule"), "edit"),
                        "employee_placements": ("employees", "view")})
