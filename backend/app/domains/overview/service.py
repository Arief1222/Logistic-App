"""Ringkasan dashboard per hak akses dan pusat peringatan."""
from __future__ import annotations

import json
import re
from datetime import datetime, timedelta
from typing import Any

from app.core.database import db, utc_now
from app.domains.auth.service import _now, _wib_tz, actor_sites, has_access, site_scope_clause
from app.domains.bpjs.service import _bpjs_reminders
from app.domains.documents.common import UNASSIGNED_SITE, _days_left, pkhl_info_map, pkwt_info_map
from app.domains.employees.records import BPJS_REMIND_DAYS, CONTRACT_REMIND_DAYS
from app.domains.projects.absensi_reader import _absensi_doc

# ---------------------------------------------------------------------------
# Ringkasan (V54): angka dihitung di server per bagian sesuai hak akses; periode & site bisa dipilih;
# daftar "Perlu perhatian" lengkap; tren agregat; ekspor Excel.
# ---------------------------------------------------------------------------
MODULE_SUMMARY_STALE_DAYS = 7


def _month_or_current(month: str | None) -> str:
    if month and re.fullmatch(r"\d{4}-(0[1-9]|1[0-2])", month):
        return month
    return datetime.now(_wib_tz()).strftime("%Y-%m")


def _summary_employee_where(actor: dict[str, Any] | None, site: str | None, alias: str = "e") -> tuple[str, list[Any]]:
    clauses, params = [], []
    sc, sp = site_scope_clause(actor, f"{alias}.site_name")
    if sc:
        clauses.append(sc); params.extend(sp)
    if site == UNASSIGNED_SITE:
        clauses.append(f"TRIM(COALESCE({alias}.site_name,''))=''")
    elif site:
        clauses.append(f"{alias}.site_name=? COLLATE NOCASE"); params.append(site)
    return (" AND ".join(clauses)), params


def build_summary(actor: dict[str, Any] | None, month: str | None = None, site: str | None = None) -> dict[str, Any]:
    from app.domains.approvals.service import _pending_approval_count  # impor tertunda (hindari impor melingkar)
    from app.domains.backup.service import _meta_get  # impor tertunda (hindari impor melingkar)
    now_wib = datetime.now(_wib_tz())
    month = _month_or_current(month)
    today = now_wib.strftime("%Y-%m-%d")
    can = lambda m, lvl="view": has_access(actor, m, lvl)
    sections = {"employees": can("employees"), "bpjs": can("bpjs"), "pkwt": can("pkwt"),
                "pkhl": can("pkhl"), "gw": can("salaryModule"), "scm": can("jntModule"), "audit": can("audit"),
                "approvals": can("approvals"), "blacklist": can("blacklist")}
    out: dict[str, Any] = {"month": month, "today": today, "site": site or "", "sections": sections, "generated_at": utc_now()}
    attention: list[dict[str, Any]] = []
    def attn(key, level, count, title, hint, go, **extra):
        if count:
            attention.append({"key": key, "level": level, "count": count, "title": title, "hint": hint, "go": go, **extra})
    ew, ep = _summary_employee_where(actor, site)
    ewhere = f" WHERE {ew}" if ew else ""
    eand = f" AND {ew}" if ew else ""
    with db() as conn:
        if sections["employees"]:
            st = {r[0] or "aktif": r[1] for r in conn.execute(f"SELECT e.employment_status, COUNT(*) FROM employees e{ewhere} GROUP BY e.employment_status", ep)}
            out["active_employees"] = st.get("aktif", 0)
            cov = conn.execute(f"""SELECT COUNT(*) total,
                SUM(COALESCE(e.nik,'')<>'') nik, SUM(COALESCE(e.bank_account_number,'')<>'') rek, SUM(COALESCE(e.bpjs_number,'')<>'') bpjs,
                SUM(COALESCE(e.phone_number,'')<>'') hp,
                SUM(e.employment_type='Reguler') reg, SUM(e.employment_type='PHL') phl, SUM(e.employment_type='Belum ditentukan') undetermined,
                SUM(e.employment_type='Reguler' AND EXISTS (SELECT 1 FROM pkwt_contracts c WHERE c.employee_id=e.id AND c.is_deleted=0)) pkwt,
                SUM(e.employment_type='PHL' AND EXISTS (SELECT 1 FROM pkhl_documents d WHERE d.employee_id=e.id AND d.is_deleted=0)) pkhl,
                SUM(TRIM(COALESCE(e.site_name,''))='') no_site
                FROM employees e WHERE e.employment_status='aktif'{eand}""", ep).fetchone()
            out["employees_status"] = {"aktif": st.get("aktif", 0), "resign": st.get("resign", 0), "blacklist": st.get("blacklist", 0)}
            out["employees_coverage"] = {k: (cov[k] or 0) for k in ("total", "nik", "rek", "bpjs", "hp", "reg", "phl", "pkwt", "pkhl", "undetermined", "no_site")}
            c = out["employees_coverage"]
            dup_nik = conn.execute(f"SELECT COUNT(*) FROM (SELECT e.nik FROM employees e WHERE e.nik<>''{eand} GROUP BY e.nik HAVING COUNT(*)>1)", ep).fetchone()[0]
            conflicts = conn.execute("SELECT COUNT(*) FROM sync_conflicts WHERE status='open'").fetchone()[0] if actor_sites(actor) is None else 0
            out["sync_conflicts_open"] = conflicts
            out["duplicate_nik_groups"] = dup_nik
            attn("undetermined", "violet", c["undetermined"], f"{c['undetermined']} karyawan aktif posisinya belum ditentukan",
                 "Tidak masuk pemeriksaan PKWT maupun PKHL — tetapkan Reguler/PHL", "employees", filter={"employment_type": "Belum ditentukan"})
            attn("no_nik", "amber", c["total"] - c["nik"], f"{c['total'] - c['nik']} karyawan aktif tanpa NIK", "Lengkapi NIK agar dokumen & impor dapat dicocokkan",
                 "employees")
            attn("dup_nik", "red", dup_nik, f"{dup_nik} NIK dipakai lebih dari satu karyawan", "Gabungkan data ganda di Master Data", "employees", action="duplicates")
            attn("no_site", "violet", c["no_site"], f"{c['no_site']} karyawan aktif belum punya site", "Tempatkan ke folder site di Master Data", "employees",
                 filter={"site": UNASSIGNED_SITE})
            attn("sync_conflicts", "amber", conflicts, f"{conflicts} konflik sinkron belum ditangani", "Periksa daftar konflik di Master Data", "employees", action="conflicts")
            for scope in ("pkwt", "pkhl", "bpjs"):
                if sections[scope]:
                    flagged = conn.execute(f"SELECT COUNT(*) FROM employees e WHERE e.{scope}_check=1{eand}", ep).fetchone()[0]
                    attn(f"{scope}_flagged", "blue", flagged, f"{flagged} karyawan ditandai perlu dicek ({scope.upper()})", "Buka halaman Pengecekan", scope, panel="check")
        if sections["blacklist"] or sections["approvals"]:
            out["blacklist_reviews_pending"] = conn.execute("SELECT COUNT(*) FROM employee_reviews WHERE status='pending'").fetchone()[0]
            attn("blacklist_reviews", "red", out["blacklist_reviews_pending"], f"{out['blacklist_reviews_pending']} data karyawan Blacklist muncul kembali",
                 "Putuskan: izinkan sekali, cabut blacklist, atau tolak", "settings", panel="approvals")
        if sections["approvals"]:
            pend = _pending_approval_count(conn, actor)
            out["approvals_pending"] = pend
            attn("approvals", "blue", pend, f"{pend} permintaan menunggu persetujuan", "Pendaftaran akun & perubahan data penting", "settings", panel="approvals")
        for scope in ("pkwt", "pkhl", "bpjs"):
            if not sections[scope]:
                continue
            orphans = conn.execute("SELECT COUNT(*) FROM import_orphans WHERE scope=?", (scope,)).fetchone()[0] if actor_sites(actor) is None else 0
            out[f"{scope}_orphans"] = orphans
            attn(f"{scope}_orphans", "amber", orphans, f"{orphans} data {scope.upper()} hasil impor tanpa karyawan", "Perbaiki NIK atau lengkapi Master Data", scope, panel="check")
        if sections["pkwt"]:
            info = pkwt_info_map(conn)
            reg = conn.execute(f"SELECT e.id FROM employees e WHERE e.employment_status='aktif' AND e.employment_type='Reguler'{eand}", ep).fetchall()
            al = [a for r in reg for a in (info.get(r["id"]) or {}).get("alerts", [])]
            out["pkwt_alerts"] = {k: al.count(k) for k in ("expired", "soon", "limit_exceeded", "limit_near", "compensation_due", "no_dates", "duplicate")}
            out["pkwt_missing"] = sum(1 for r in reg if r["id"] not in info)
            p = out["pkwt_alerts"]
            attn("pkwt_expired", "red", p["expired"], f"{p['expired']} PKWT karyawan aktif sudah berakhir", "Perpanjang atau ubah status karyawan", "pkwt", filter={"status": "expired"})
            attn("pkwt_soon", "amber", p["soon"], f"{p['soon']} PKWT berakhir dalam {CONTRACT_REMIND_DAYS} hari", "Siapkan perpanjangan", "pkwt", filter={"status": "soon"})
            attn("pkwt_limit", "red", p["limit_exceeded"], f"{p['limit_exceeded']} karyawan melewati batas 5 tahun PKWT", "Periksa dengan tim legal (PP 35/2021)", "pkwt", filter={"status": "limit"})
            attn("pkwt_limit_near", "amber", p["limit_near"], f"{p['limit_near']} karyawan mendekati batas 5 tahun PKWT", "Kurang dari 6 bulan lagi", "pkwt", filter={"status": "limit"})
            attn("pkwt_comp", "amber", p["compensation_due"], f"{p['compensation_due']} karyawan punya PKWT berakhir tanpa catatan kompensasi", "Catat uang kompensasi", "pkwt", filter={"status": "compensation"})
            attn("pkwt_no_dates", "violet", p["no_dates"], f"{p['no_dates']} karyawan punya PKWT tanpa tanggal berlaku", "Isi tanggal dari isi dokumen", "pkwt", filter={"status": "no_dates"})
            attn("pkwt_duplicate", "amber", p["duplicate"], f"{p['duplicate']} karyawan punya dokumen PKWT ganda", "Rapikan dokumen ganda", "pkwt", filter={"status": "duplicate"})
            attn("pkwt_missing", "violet", out["pkwt_missing"], f"{out['pkwt_missing']} karyawan Reguler aktif belum punya PKWT", "Impor atau isi PKWT", "pkwt", panel="check")
            mism = conn.execute(f"SELECT COUNT(*) FROM employees e WHERE e.employment_type<>'Reguler' AND EXISTS (SELECT 1 FROM pkwt_contracts c WHERE c.employee_id=e.id AND c.is_deleted=0){eand}", ep).fetchone()[0]
            attn("pkwt_mismatch", "amber", mism, f"{mism} karyawan non-Reguler masih punya PKWT", "Dokumen tidak sesuai posisi", "pkwt", panel="check")
        if sections["pkhl"]:
            info = pkhl_info_map(conn)
            phl = conn.execute(f"SELECT e.id, e.employee_name, e.company_name FROM employees e WHERE e.employment_status='aktif' AND e.employment_type='PHL'{eand}", ep).fetchall()
            states = [(info.get(r["id"]) or {}).get("state", "") for r in phl]
            out["pkhl_alerts"] = {"expired": states.count("expired"), "soon": states.count("soon"),
                                  "no_dates": sum(1 for r in phl if r["id"] in info and info[r["id"]].get("undated_count")),
                                  "duplicate": sum(1 for r in phl if r["id"] in info and info[r["id"]].get("duplicate_count"))}
            out["pkhl_missing"] = sum(1 for r in phl if r["id"] not in info)
            p = out["pkhl_alerts"]
            attn("pkhl_expired", "red", p["expired"], f"{p['expired']} PKHL karyawan aktif sudah berakhir", "Perbarui perjanjian", "pkhl", filter={"status": "expired"})
            attn("pkhl_soon", "amber", p["soon"], f"{p['soon']} PKHL berakhir dalam {CONTRACT_REMIND_DAYS} hari", "Siapkan perjanjian baru", "pkhl", filter={"status": "soon"})
            attn("pkhl_no_dates", "violet", p["no_dates"], f"{p['no_dates']} karyawan punya PKHL tanpa tanggal berlaku", "Isi tanggal dari isi dokumen", "pkhl", filter={"status": "no_dates"})
            attn("pkhl_duplicate", "amber", p["duplicate"], f"{p['duplicate']} karyawan punya dokumen PKHL ganda", "Rapikan dokumen ganda", "pkhl", filter={"status": "duplicate"})
            attn("pkhl_missing", "violet", out["pkhl_missing"], f"{out['pkhl_missing']} karyawan PHL aktif belum punya PKHL", "Impor atau isi PKHL", "pkhl", panel="check")
        if sections["bpjs"]:
            rem = _bpjs_reminders(conn, actor)
            out["bpjs_reminders"] = {k: len(v) for k, v in rem.items()}
            attn("bpjs_missing", "amber", len(rem["no_bpjs"]), f"{len(rem['no_bpjs'])} karyawan aktif belum punya BPJS lebih dari {BPJS_REMIND_DAYS} hari",
                 "Daftarkan ke BPJS lalu isi nomor KPJ", "bpjs", panel="check")
            attn("bpjs_deactivate", "amber", len(rem["to_deactivate"]), f"{len(rem['to_deactivate'])} karyawan Resign/Blacklist BPJS-nya belum dinonaktifkan",
                 "Laporkan nonaktif ke BPJS lalu tandai di halaman BPJS", "bpjs")
        # Proyek GW/SCM — angka uang hanya dikirim ke akun yang boleh membuka modulnya.
        try:
            row = conn.execute("SELECT value FROM app_meta WHERE key='module_summary'").fetchone()
            ms = json.loads(row["value"]) if row else {}
        except Exception:
            ms = {}
        stale_before = (_now() - timedelta(days=MODULE_SUMMARY_STALE_DAYS)).isoformat()
        mod: dict[str, Any] = {}
        for key, sec in (("absensi", "gw"), ("jnt", "scm")):
            if sections[sec] and isinstance(ms.get(key), dict):
                mod[key] = {k: {**v, "stale": (v.get("updated_at") or "") < stale_before} for k, v in ms[key].items()}
        out["module_summary"] = mod
        out["module_summary_stale_days"] = MODULE_SUMMARY_STALE_DAYS
        gw: dict[str, dict[str, int]] = {}
        if sections["gw"]:
            try:
                cfg = _absensi_doc(conn, "config--proyekgw") or {}
                for p in cfg.get("list") or []:
                    code = str(p.get("gw") or "")
                    if not re.fullmatch(r"[A-Z0-9]{1,8}", code):
                        continue
                    g = gw.setdefault("GW " + code, {"active": 0, "archived": 0})
                    # V56: sama dengan modul — arsip 10 hari setelah bulannya berakhir
                    g["archived" if str(p.get("bulan") or "") < (datetime.now(_wib_tz()) - timedelta(days=10)).strftime("%Y-%m") else "active"] += 1
            except Exception:
                pass
        out["gw_projects"] = gw
        stale = sum(1 for v in mod.values() for x in v.values() if x.get("stale") and x.get("period") == month)
        attn("module_stale", "blue", stale, f"{stale} ringkasan proyek bulan ini lebih dari {MODULE_SUMMARY_STALE_DAYS} hari tidak diperbarui",
             "Buka proyeknya di modul GW/SCM agar angka diperbarui", "salaryModule" if sections["gw"] else "jntModule")
        if (actor or {}).get("is_owner"):
            lb = (_meta_get(conn, "last_backup", {}) or {}).get("at", "")
            old = not lb or lb < (_now() - timedelta(days=2)).isoformat()
            attn("backup_old", "red" if old and lb else "amber", 1 if old else 0,
                 "Cadangan database belum dibuat" if not lb else "Cadangan database terakhir lebih dari 2 hari lalu",
                 "Periksa penjadwal atau buat cadangan sekarang di Pengaturan → Cadangan", "settings", panel="users")
        if sections["audit"]:
            out["audit_24h"] = conn.execute("SELECT COUNT(*) FROM audit_log WHERE at >= ?", ((_now() - timedelta(hours=24)).isoformat(),)).fetchone()[0]
            denied = conn.execute("SELECT COUNT(*) FROM audit_log WHERE action IN ('access_denied','login_blocked_ip') AND at >= ?", ((_now() - timedelta(hours=24)).isoformat(),)).fetchone()[0]
            attn("access_denied", "blue", denied, f"{denied} akses ditolak / login diblokir dalam 24 jam terakhir", "Lihat Log Aktivitas", "settings", panel="audit")
    order = {"red": 0, "amber": 1, "violet": 2, "blue": 3}
    out["attention"] = sorted(attention, key=lambda a: (order.get(a["level"], 9), -a["count"]))
    return out


ALERT_ISSUE = {
    "expired": ("red", "Kontrak sudah berakhir"), "soon": ("amber", "Berakhir ≤{d} hari"), "limit_exceeded": ("red", "Lewat batas 5 tahun PKWT"),
    "limit_near": ("amber", "Mendekati batas 5 tahun"), "compensation_due": ("amber", "Kompensasi belum dicatat"),
    "no_dates": ("violet", "Ada dokumen tanpa tanggal"), "duplicate": ("amber", "Dokumen ganda"), "missing": ("violet", "Belum punya dokumen"),
    "no_bpjs": ("amber", "Belum punya BPJS > {b} hari"), "to_deactivate": ("amber", "BPJS belum dinonaktifkan (Resign/Blacklist)")}


def _alerts_core(actor: dict[str, Any], site: str | None = None) -> dict[str, Any]:
    summ = build_summary(actor, site=site)
    attention = list(summ["attention"])
    items: list[dict[str, Any]] = []
    fmt_issue = lambda k: (ALERT_ISSUE[k][0], ALERT_ISSUE[k][1].format(d=CONTRACT_REMIND_DAYS, b=BPJS_REMIND_DAYS))
    ew, ep = _summary_employee_where(actor, site)
    eand = f" AND {ew}" if ew else ""
    with db() as conn:
        if has_access(actor, "pkwt"):
            info = pkwt_info_map(conn)
            for e in conn.execute(f"SELECT e.id, e.employee_name, e.site_name FROM employees e WHERE e.employment_status='aktif' AND e.employment_type='Reguler'{eand}", ep):
                i = info.get(e["id"])
                keys = list(i["alerts"]) if i else ["missing"]
                if not keys:
                    continue
                cur = (i or {}).get("current") or {}
                items.append({"menu": "pkwt", "employee_id": e["id"], "employee_name": e["employee_name"], "site_name": e["site_name"],
                              "doc": cur.get("contract_number", ""), "end": cur.get("end_date", ""), "days_left": _days_left(cur.get("end_date")),
                              "issues": [dict(zip(("level", "label"), fmt_issue(k)), key=k) for k in keys]})
        if has_access(actor, "pkhl"):
            info = pkhl_info_map(conn)
            phl = conn.execute(f"SELECT e.id, e.employee_name, e.site_name, e.company_name FROM employees e WHERE e.employment_status='aktif' AND e.employment_type='PHL'{eand}", ep).fetchall()
            for e in phl:
                i = info.get(e["id"])
                keys = []
                if not i:
                    keys.append("missing")
                else:
                    if i["state"]:
                        keys.append(i["state"])
                    if i.get("undated_count"):
                        keys.append("no_dates")
                    if i.get("duplicate_count"):
                        keys.append("duplicate")
                if not keys:
                    continue
                cur = (i or {}).get("current") or {}
                items.append({"menu": "pkhl", "employee_id": e["id"], "employee_name": e["employee_name"], "site_name": e["site_name"],
                              "doc": cur.get("contract_number", ""), "end": cur.get("valid_until", ""), "days_left": _days_left(cur.get("valid_until")),
                              "issues": [dict(zip(("level", "label"), fmt_issue(k)), key=k) for k in keys]})
        if has_access(actor, "bpjs"):
            rem = _bpjs_reminders(conn, actor)
            for key, lst in rem.items():
                for e in lst:
                    if site and str(e.get("site_name") or "") != site:
                        continue
                    items.append({"menu": "bpjs", "employee_id": e["id"], "employee_name": e["employee_name"], "site_name": e["site_name"],
                                  "doc": "", "end": "", "days_left": None, "issues": [dict(zip(("level", "label"), fmt_issue(key)), key=key)]})
    rank = {"red": 0, "amber": 1, "violet": 2, "blue": 3}
    for it in items:
        it["level"] = min((x["level"] for x in it["issues"]), key=lambda l: rank.get(l, 9))
    items.sort(key=lambda x: (rank.get(x["level"], 9), x["days_left"] if x["days_left"] is not None else 99999, x["employee_name"].casefold()))
    counts = {lvl: sum(1 for x in items if x["level"] == lvl) for lvl in rank}
    sites = sorted({x["site_name"] for x in items if x["site_name"]}, key=str.casefold)
    return {"attention": attention, "items": items[:3000], "total": len(items), "counts": counts, "sites": sites, "generated_at": utc_now(),
            "urgent": sum(a["count"] for a in attention if a["level"] in ("red", "amber"))}
_SUMMARY_NUM = ("hc", "hadir", "hadir_reg", "hadir_phl", "upah", "tagihan", "invoice", "days_missing", "rek_bad", "unknown_names", "bpjs", "mf")
