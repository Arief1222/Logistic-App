"""Endpoint HTTP domain overview. Logika ada di modul service domain ini."""
from __future__ import annotations

import json
import math
import re
from datetime import datetime, timedelta
from io import BytesIO
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import Response

from app.core.database import db, utc_now
from app.domains.auth.service import ENDPOINT_ACCESS, _wib_tz, actor_sites, auth, has_access, principal_of, write_audit
from app.domains.overview.alerts_builder import build_alerts
from app.domains.overview.service import _SUMMARY_NUM, build_summary
from app.domains.projects import store as project_store
from app.domains.reports.service import _months_back

router = APIRouter()

@router.get("/api/v1/alerts", dependencies=[Depends(auth)])
def alerts_center(site: str | None = None, request: Request = None):
    """V56: halaman Peringatan — semua hal yang perlu ditindaklanjuti, per kategori dan per karyawan, sesuai hak akses & site akun."""
    return build_alerts(principal_of(request) or {}, site)


@router.get("/api/v1/shelter/dashboard/summary", dependencies=[Depends(auth)])
def dashboard_summary(month: str | None = None, site: str | None = None, request: Request = None):
    return build_summary(principal_of(request), month, site)


@router.get("/api/v1/shelter/dashboard/summary.xlsx", dependencies=[Depends(auth)])
def export_summary_xlsx(month: str | None = None, site: str | None = None, request: Request = None):
    """Unduh Ringkasan (angka yang boleh dilihat akun ini) sebagai Excel."""
    actor = principal_of(request) or {}
    d = build_summary(actor, month, site)
    from openpyxl import Workbook
    from openpyxl.styles import Font, PatternFill
    wb = Workbook(); ws = wb.active; ws.title = "Ringkasan"
    head_fill = PatternFill("solid", fgColor="1F4E79")
    def section(title: str):
        ws.append([]); ws.append([title]); ws.cell(ws.max_row, 1).font = Font(bold=True, size=12)
    def table(head: list[str], rows: list[list[Any]]):
        ws.append(head)
        for c in ws[ws.max_row]:
            c.font = Font(bold=True, color="FFFFFF"); c.fill = head_fill
        for r in rows:
            ws.append(r)
    ws.append(["Ringkasan Monitoring Center"]); ws["A1"].font = Font(bold=True, size=14)
    ws.append([f"Periode {d['month']} · Site: {d['site'] or 'semua'} · diunduh {datetime.now(_wib_tz()).strftime('%d/%m/%Y %H:%M')} WIB oleh {actor.get('username', '')}"])
    section("Perlu perhatian")
    table(["Hal", "Jumlah", "Tindakan"], [[a["title"], a["count"], a["hint"]] for a in d["attention"]] or [["Tidak ada", 0, ""]])
    if d["sections"]["employees"]:
        section("Master Data (karyawan aktif)")
        c, s = d["employees_coverage"], d["employees_status"]
        table(["Indikator", "Jumlah", "Dari", "%"], [
            ["Aktif", s["aktif"], "", ""], ["Resign", s["resign"], "", ""], ["Blacklist", s["blacklist"], "", ""],
            *[[lbl, c[k], c[base], round(c[k] * 100 / c[base]) if c[base] else 0] for lbl, k, base in
              (("NIK", "nik", "total"), ("No HP", "hp", "total"), ("Rekening", "rek", "total"), ("No BPJS", "bpjs", "total"),
               ("PKWT (Reguler)", "pkwt", "reg"), ("PKHL (PHL)", "pkhl", "phl"))]])
    for key, title in (("absensi", "Proyek GW"), ("jnt", "Proyek SCM")):
        rows = list((d["module_summary"].get(key) or {}).values())
        if rows:
            section(title)
            table(["Proyek", "Grup", "Periode", "HC", "Hadir", "Upah", "Tagihan", "Diperbarui", "Perlu diperbarui"],
                  [[x.get("name"), x.get("group"), x.get("period"), x.get("hc"), x.get("hadir"), x.get("upah"), x.get("tagihan"), x.get("updated_at"),
                    "ya" if x.get("stale") else ""] for x in sorted(rows, key=lambda x: x.get("period", ""), reverse=True)])
    for col, w in zip("ABCDEFGHI", (48, 12, 40, 10, 10, 16, 16, 24, 14)):
        ws.column_dimensions[col].width = w
    with db() as conn:
        write_audit(conn, actor, "summary_exported", {"month": d["month"], "site": d["site"]})
    buf = BytesIO(); wb.save(buf)
    return Response(content=buf.getvalue(), media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={"Content-Disposition": f'attachment; filename="Ringkasan-{d["month"]}.xlsx"', "Cache-Control": "no-store"})


@router.post("/api/v1/shelter/module-summary", dependencies=[Depends(auth)])
def post_module_summary(payload: dict[str, Any]):
    """Modul GW/SCM mengirim ringkasan angka per proyek (tanpa nama/NIK/rekening) untuk menu Ringkasan."""
    module = str(payload.get("module") or "")
    if module not in {"absensi", "jnt"}:
        raise HTTPException(status_code=400, detail="Modul tidak dikenal.")
    items = payload.get("items") if isinstance(payload.get("items"), list) else []
    clean = []
    for it in items[:200]:
        if not isinstance(it, dict):
            continue
        c = {"key": str(it.get("key") or "")[:80], "name": str(it.get("name") or "")[:120],
             "period": str(it.get("period") or "")[:7], "group": str(it.get("group") or "")[:40], "archived": bool(it.get("archived")),
             "site": str(it.get("site") or "")[:120], "start": str(it.get("start") or "")[:10], "end": str(it.get("end") or "")[:10],
             "inv_no": str(it.get("inv_no") or "")[:60]}
        for k in _SUMMARY_NUM:
            try:
                v = float(it.get(k) or 0)
                c[k] = round(v, 2) if math.isfinite(v) and abs(v) < 1e13 else 0
            except (TypeError, ValueError):
                c[k] = 0
        if c["key"]:
            clean.append(c)
    with db() as conn:
        row = conn.execute("SELECT value FROM app_meta WHERE key='module_summary'").fetchone()
        try:
            data = json.loads(row["value"]) if row else {}
        except ValueError:
            data = {}
        bucket = data.get(module) if isinstance(data.get(module), dict) else {}
        if payload.get("replace"):
            bucket = {}
        for c in clean:
            bucket[c["key"]] = {**c, "updated_at": utc_now()}
            # V57: simpan riwayat angka per proyek per bulan untuk menu Laporan (tidak hilang walau proyek dihapus dari modul)
            if re.fullmatch(r"\d{4}-\d{2}", c.get("period") or ""):
                conn.execute("""INSERT INTO module_history(module,project_key,period,site,name,hc,hadir,upah,tagihan,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)
                    ON CONFLICT(module,project_key) DO UPDATE SET period=excluded.period, site=excluded.site, name=excluded.name, hc=excluded.hc,
                    hadir=excluded.hadir, upah=excluded.upah, tagihan=excluded.tagihan, updated_at=excluded.updated_at""",
                             (module, c["key"], c["period"], c.get("site") or c.get("group") or "", c["name"], c["hc"], c["hadir"], c["upah"], c["tagihan"], utc_now()))
        data[module] = dict(sorted(bucket.items(), key=lambda kv: kv[1].get("period", ""), reverse=True)[:300])
        conn.execute("INSERT INTO app_meta(key,value,updated_at) VALUES('module_summary',?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at",
                     (json.dumps(data, ensure_ascii=False), utc_now()))
    return {"ok": True, "stored": len(clean)}


@router.get("/api/v1/overview/attendance-trend", dependencies=[Depends(auth)])
def overview_attendance_trend(mode: str = "daily", site: str | None = None, request: Request = None):
    """Tren kehadiran dari absensi proyek GW & SCM: per hari (30 hari) atau per bulan (12 bulan), per site, Reguler/PHL."""
    actor = principal_of(request) or {}
    mods = tuple(m for m, menu in (("absensi", "salaryModule"), ("jnt", "jntModule")) if has_access(actor, menu))
    sites = actor_sites(actor)
    if site:
        if sites is not None and site.strip().casefold() not in sites:
            raise HTTPException(status_code=403, detail="Site di luar akses akun Anda.")
        sites = [site.strip().casefold()]
    today = datetime.now(_wib_tz()).date()
    if mode == "monthly":
        keys = _months_back(12)
        date_from, date_to = keys[0] + "-01", today.isoformat()
    else:
        keys = [(today - timedelta(days=i)).isoformat() for i in range(29, -1, -1)]
        date_from, date_to = keys[0], keys[-1]
    with db() as conn:
        rows = project_store.attendance_trend(conn, date_from, date_to, sites, mods)
    series: dict[str, dict[str, Any]] = {}
    per_site: dict[str, dict[str, int]] = {}
    for r in rows:
        k = r["day"] if mode != "monthly" else r["day"][:7]
        s = series.setdefault(k, {"Reguler": 0, "PHL": 0, "Belum ditentukan": 0})
        s[r["type"]] = s.get(r["type"], 0) + r["count"]
        ps = per_site.setdefault(r["site"] or "(tanpa site)", {"Reguler": 0, "PHL": 0, "Belum ditentukan": 0})
        ps[r["type"]] = ps.get(r["type"], 0) + r["count"]
    unit = "orang-hari" if mode == "monthly" else "orang"
    return {"available": bool(mods), "mode": mode, "unit": unit, "keys": keys,
            "series": [{"key": k, **series.get(k, {"Reguler": 0, "PHL": 0, "Belum ditentukan": 0})} for k in keys],
            "sites": [{"site": s, **v, "total": sum(v.values())} for s, v in sorted(per_site.items(), key=lambda x: -sum(x[1].values()))]}


ENDPOINT_ACCESS.update({"overview_attendance_trend": ("overview", "view")})
