"""Impor absensi harian Gateway (mesin absen & file shift)."""
from __future__ import annotations

import json
import re
import time
from typing import Any

from fastapi import HTTPException

from app.core import dbcompat as dbapi
from app.core.config import DATA_DIR
from app.core.database import utc_now
from app.domains.auth.service import ENDPOINT_ACCESS, write_audit
from app.domains.export_templates import render as export_render
from app.domains.gateway import attendance_export as gw_export
from app.domains.jobs.service import V59_PERIODIC
from app.domains.projects import store as project_store
from app.domains.projects.absensi_reader import ABSENSI_MASTER_CHUNKS, _absensi_doc, _absensi_master_list, _absensi_ws_prefix

GW_DAILY_STAGING = DATA_DIR / "gw_daily_staging"
GW_DAILY_MAX_FILES = 62
GW_DAILY_MAX_BYTES = 10 * 1024 * 1024


def _gw_projects(conn: dbapi.Connection, gw: str, months: list[str] | None = None, gw_name: str = "") -> list[dict[str, Any]]:
    """Proyek Gateway (config--proyekgw) untuk satu kode GW — prefix sama dengan modul & ekspor."""
    config = _absensi_doc(conn, "config--proyekgw") or {}
    out, seen = [], set()
    for p in (config.get("list") if isinstance(config, dict) else None) or []:
        if not isinstance(p, dict) or str(p.get("gw") or "") != gw:
            continue
        bulan = str(p.get("bulan") or "")
        if months is not None and bulan not in months:
            continue
        site = p.get("site")
        if site is None:
            site = ("PAGI" if re.search(r"PAGI", str(p.get("nama") or ""), re.I) else "MALAM") if gw == "SUB" else ""
        prefix = _absensi_ws_prefix(gw, site)
        if (prefix, bulan) in seen:
            continue
        seen.add((prefix, bulan))
        out.append({"id": p.get("id"), "nama": str(p.get("nama") or f"{gw_name or 'Gateway ' + gw} {site}".strip()),
                    "site": str(site or "").strip().upper(), "bulan": bulan, "prefix": prefix})
    return out


def _module_write(conn: dbapi.Connection, actor: dict[str, Any] | None, doc_id: str, data: Any) -> int:
    """Tulis dokumen modul absensi seperti PUT module-store (revisi naik → klien lain memuat ulang)."""
    stored = project_store.store_payload(conn, "absensi", doc_id, data)
    conn.execute("""INSERT INTO module_store(module,doc_id,payload_json,revision,updated_at)
        VALUES('absensi',?,?,1,?) ON CONFLICT(module,doc_id) DO UPDATE SET
        payload_json=excluded.payload_json, revision=module_store.revision+1, updated_at=excluded.updated_at""",
                 (doc_id, stored, utc_now()))
    row = conn.execute("SELECT revision FROM module_store WHERE module='absensi' AND doc_id=?", (doc_id,)).fetchone()
    return row["revision"]


def _alias_map(conn: dbapi.Connection, scope: str, target: str) -> dict[str, str]:
    out: dict[str, str] = {}
    for r in conn.execute("SELECT alias_key, nik, target FROM name_aliases WHERE scope=? AND (target=? OR target='') ORDER BY target",
                          (scope, target)):
        out[r["alias_key"]] = r["nik"]
    return out


def _central_by_nik(conn: dbapi.Connection) -> dict[str, dict[str, str]]:
    out: dict[str, dict[str, str]] = {}
    for r in conn.execute("""SELECT nik, employee_name, join_date, employment_type, site_name, company_name, phone_number,
                             bank_name, bank_account_number, bank_account_holder FROM employees WHERE nik<>''
                             ORDER BY is_active DESC, created_at"""):
        nik = re.sub(r"\D", "", r["nik"] or "")
        if nik and nik not in out:
            out[nik] = {"nama": r["employee_name"] or "", "doj": r["join_date"] or "", "jabatan": r["employment_type"] or "",
                        "site": r["site_name"] or "", "perusahaan": r["company_name"] or "", "no_hp": r["phone_number"] or "",
                        "bank": r["bank_name"] or "", "no_rekening": r["bank_account_number"] or "",
                        "pemilik_rekening": r["bank_account_holder"] or ""}
    return out


def _resolve_row(row: dict, central: dict, by_name: dict, aliases: dict) -> dict:
    """Lengkapi NIK dari padanan nama / nama unik di Master Data. Tidak menebak bila ada lebih dari satu."""
    out = dict(row)
    if out["nik"]:
        out["match"] = "nik"
        return out
    key = export_render.name_key(out["nama"])
    if key in aliases:
        out.update(nik=aliases[key], match="padanan nama")
    elif len(by_name.get(key, [])) == 1:
        out.update(nik=by_name[key][0], match="nama di Master Data")
    else:
        out["match"] = ""
    return out


def _daily_plan(conn: dbapi.Connection, gw: str, files: list[dict], progress: Any = None) -> dict[str, Any]:
    central = _central_by_nik(conn)
    by_name: dict[str, list[str]] = {}
    for nik, c in central.items():
        by_name.setdefault(export_render.name_key(c["nama"]), []).append(nik)
    aliases = _alias_map(conn, "gw", gw)
    rows: list[dict] = []
    for f in files:
        for r in f["rows"]:
            x = _resolve_row(r, central, by_name, aliases)
            x["file"] = f["filename"]
            x["kind"] = f["kind"]
            if not x["nik"]:
                x["status"], x["reason"] = "skip", "Tanpa NIK dan tidak cocok dengan Master Data/padanan nama"
            elif len(x["nik"]) != 16:
                x["status"], x["reason"] = "warn", "NIK bukan 16 digit"
            else:
                x["status"], x["reason"] = "ok", ""
            x["in_master"] = x["nik"] in central
            rows.append(x)
            if progress:
                progress.tick()
    months = sorted({r["date"][:7] for r in rows})
    return {"rows": rows, "months": months, "projects": _gw_projects(conn, gw, months)}


def _mask_nik16(v: str) -> str:
    v = str(v or "")
    return v[:4] + "•" * max(0, len(v) - 8) + v[-4:] if len(v) > 8 else ("•" * len(v))


def _public_daily(plan: dict) -> dict[str, Any]:
    rows = [{"file": r["file"], "date": r["date"], "nik": _mask_nik16(r["nik"]), "nama": r["nama"], "tipe": r["tipe"],
             "shift": r.get("shift", ""), "jam_in": r["jam_in"], "jam_out": r["jam_out"], "status": r["status"],
             "reason": r["reason"], "match": r.get("match", ""), "in_master": r["in_master"]} for r in plan["rows"]]
    cnt = {"rows": len(rows), "ok": sum(1 for r in rows if r["status"] == "ok"), "warn": sum(1 for r in rows if r["status"] == "warn"),
           "skip": sum(1 for r in rows if r["status"] == "skip"), "with_out": sum(1 for r in rows if r["jam_out"])}
    return {"rows": rows[:2000], "counts": cnt, "months": plan["months"],
            "projects": [{"prefix": p["prefix"], "nama": p["nama"], "bulan": p["bulan"], "site": p["site"]} for p in plan["projects"]]}


def _daily_manifest(token: str) -> dict[str, Any]:
    if not re.fullmatch(r"[0-9a-f]{32}", token or ""):
        raise HTTPException(status_code=404, detail="Pratinjau tidak ditemukan.")
    p = GW_DAILY_STAGING / f"{token}.json"
    if not p.is_file():
        raise HTTPException(status_code=410, detail="Pratinjau sudah kedaluwarsa. Unggah ulang file absensi.")
    return json.loads(p.read_text(encoding="utf-8"))


def apply_gw_daily(conn: dbapi.Connection, actor: dict[str, Any], man: dict, targets: dict[str, str], progress: Any = None) -> dict[str, Any]:
    gw = man["gw"]
    plan = _daily_plan(conn, gw, man["files"])
    projects = {(p["prefix"], p["bulan"]): p for p in _gw_projects(conn, gw)}
    stats = {"added": 0, "exists": 0, "skipped": 0, "out_saved": 0, "members_added": 0, "docs": 0, "nik_conflict": 0, "nik_conflicts": []}
    by_target: dict[tuple[str, str], list[dict]] = {}
    for r in plan["rows"]:
        if r["status"] == "skip":
            stats["skipped"] += 1
            continue
        prefix = targets.get(r["tipe"]) if r["tipe"] in targets else targets.get("*")
        if prefix is None:
            raise HTTPException(status_code=400, detail="Pilih proyek tujuan untuk Reguler dan PHL.")
        month = r["date"][:7]
        if (prefix, month) not in projects:
            raise HTTPException(status_code=400, detail=f"Proyek tujuan untuk bulan {month} belum dibuat di modul Gateway {gw}. "
                                                        "Buat proyeknya dulu, lalu ulangi Terapkan.")
        by_target.setdefault((prefix, month), []).append(r)
    # V61: 1 NIK = 1 site + 1 jenis kerja. Baris yang melanggar dilewati (tidak masuk absensi maupun anggota proyek).
    for key in list(by_target):
        prefix, rows = key[0], by_target[key]
        site = project_store.gw_site_for_prefix(prefix)
        bad = {c["nik"]: c for c in project_store.check_nik_rules(
            conn, "absensi", prefix, site, [(r["nik"], r["nama"], project_store.gw_jenis(r["tipe"])) for r in rows], additive=True)}
        if bad:
            kept = [r for r in rows if project_store.clean_nik(r["nik"]) not in bad]
            stats["nik_conflict"] += len(rows) - len(kept)
            seen = {c["nik"] for c in stats["nik_conflicts"]}
            stats["nik_conflicts"].extend(c for n, c in bad.items() if n not in seen and len(stats["nik_conflicts"]) < 50)
            by_target[key] = kept
    central = _central_by_nik(conn)
    if progress:
        progress.stage(2, 3, "Menambahkan absensi", items=sum(len(v) for v in by_target.values()), unit="baris")
    for (prefix, month), rows in sorted(by_target.items()):
        doc = gw_export.load_attendance_doc(conn, prefix, month)
        days = doc.get("days") or {}
        new_days: dict[str, list] = {}
        outs: dict[str, dict] = {}
        for r in rows:
            dd = r["date"][8:10]
            cur = new_days.setdefault(dd, [list(e) if isinstance(e, (list, tuple)) else e for e in (days.get(dd) or [])])
            code_new = r.get("shift") or gw_export.shift_from_hour(r["jam_in"]) or ""
            dup = None
            for e in cur:
                if not isinstance(e, list) or len(e) < 3 or str(e[0]) != r["nik"] or str(e[2]) != r["tipe"]:
                    continue
                code_old = gw_export.shift_from_hour(e[1]) or ""
                if not code_old or not code_new or code_old == code_new:
                    dup = e
                    break
            if dup is None:
                cur.append([r["nik"], r["jam_in"], r["tipe"]])
                stats["added"] += 1
            else:
                stats["exists"] += 1
            if r["jam_out"]:
                outs.setdefault(dd, {})[f"{r['nik']}|{r['tipe']}"] = r["jam_out"]
            if progress:
                progress.tick()
        for dd, entries in new_days.items():
            if entries != (days.get(dd) or []):
                _module_write(conn, actor, f"{prefix}absen_d--{month}-{dd}", {"e": entries})
                stats["docs"] += 1
        for dd, o in outs.items():
            doc_id = f"{prefix}absen_out--{month}-{dd}"
            cur = project_store.get(conn, "absensi", doc_id) or {}
            merged = dict(cur.get("o") or {})
            added = {k: v for k, v in o.items() if k not in merged}  # Jam Out yang sudah ada tidak ditimpa
            if added:
                merged.update(added)
                _module_write(conn, actor, doc_id, {"o": merged})
                stats["out_saved"] += len(added)
                stats["docs"] += 1
        # anggota proyek yang belum ada → tambahkan (data lama tidak diubah)
        members = _absensi_master_list(conn, prefix) or []
        have = {(re.sub(r"\D", "", str(m.get("nik") or "")), str(m.get("tipe") or "")) for m in members}
        fresh = []
        for r in rows:
            key = (r["nik"], r["tipe"])
            if key in have:
                continue
            have.add(key)
            c = central.get(r["nik"]) or {}
            fresh.append({"nik": r["nik"], "nama": c.get("nama") or r["nama"], "hp": r.get("hp") or "", "tipe": r["tipe"],
                          "doj": "", "catatan": re.sub(r"^STAFF\s+", "", r.get("jabatan") or "", flags=re.I).strip().upper()})
        if fresh:
            _append_members(conn, actor, prefix, fresh)
            stats["members_added"] += len(fresh)
    write_audit(conn, actor, "gw_daily_imported", {"gw": gw, "targets": targets, **stats})
    return stats


def _raw_doc(conn: dbapi.Connection, doc_id: str) -> Any:
    """Isi dokumen apa adanya (tanpa mengisi identitas dari Master Data) agar penulisan ulang tidak mengubah data lama."""
    r = conn.execute("SELECT payload_json FROM module_store WHERE module='absensi' AND doc_id=?", (doc_id,)).fetchone()
    if not r:
        return None
    if r["payload_json"] == project_store.MARKER:
        return project_store.gw_compose(conn, doc_id, fill_identity=False)
    try:
        return json.loads(r["payload_json"])
    except ValueError:
        return None


def _append_members(conn: dbapi.Connection, actor: dict[str, Any], prefix: str, fresh: list[dict]) -> None:
    """Tambahkan anggota ke potongan master (250 per potongan, sama dengan modul)."""
    chunks = ABSENSI_MASTER_CHUNKS
    for i, ck in enumerate(chunks):
        if not fresh:
            break
        doc_id = f"{prefix}master--{ck}"
        cur = _raw_doc(conn, doc_id)
        cur = dict(cur) if isinstance(cur, dict) else ({"list": []} if i else {"list": [], "n": 1})
        lst = list(cur.get("list") or [])
        room = 250 - len(lst)
        if room <= 0:
            continue
        lst.extend(fresh[:room])
        fresh = fresh[room:]
        cur["list"] = lst
        if i and isinstance(cur, dict):
            head = _raw_doc(conn, f"{prefix}master--all") or {}
            if isinstance(head, dict) and int(head.get("n") or 1) < i + 1:
                head = dict(head)
                head["n"] = i + 1
                _module_write(conn, actor, f"{prefix}master--all", head)
        _module_write(conn, actor, doc_id, cur)
    if fresh:
        raise HTTPException(status_code=400, detail="Data karyawan proyek melebihi 5.000 orang.")


def _gw_daily_cleanup_tick() -> None:
    cutoff = time.time() - 24 * 3600
    for f in GW_DAILY_STAGING.glob("*.json") if GW_DAILY_STAGING.exists() else []:
        try:
            if f.stat().st_mtime < cutoff:
                f.unlink()
        except OSError:
            pass


V59_PERIODIC.append(_gw_daily_cleanup_tick)
ENDPOINT_ACCESS["gw_daily_import_preview"] = ("salaryModule", "edit")
ENDPOINT_ACCESS["gw_daily_import_apply"] = ("salaryModule", "edit")
