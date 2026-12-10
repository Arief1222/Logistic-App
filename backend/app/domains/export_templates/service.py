"""Template ekspor absensi: CRUD, versi, default per Gateway/proyek, pratinjau, ekspor."""
from __future__ import annotations

import calendar
import json
import re
import uuid
from datetime import datetime
from io import BytesIO
from typing import Any

from fastapi import HTTPException

from app.core import dbcompat as dbapi
from app.core.database import db, utc_now
from app.domains.auth.service import _wib_tz, site_allowed, write_audit
from app.domains.employees.profile import mask_field
from app.domains.export_templates import presets as export_presets
from app.domains.export_templates import render as export_render
from app.domains.export_templates import schema as export_schema
from app.domains.export_templates import scm_export
from app.domains.gateway import attendance_export as gw_export
from app.domains.gateway.daily_import import _alias_map, _central_by_nik, _gw_projects
from app.domains.gateway.export import GW_DEFAULT_SHIFTS, _gw_months_between, gateway_label
from app.domains.projects import store as project_store
from app.domains.projects.absensi_reader import _absensi_doc, _absensi_master_list

BUILTIN_KEYS = {"gw": ("bawaan_v58", "Bawaan V58"), "scm": ("bawaan_scm", "Bawaan SCM")}
TEMPLATE_PREVIEW_ROWS = 10


def _builtin_definition(scope: str) -> dict[str, Any]:
    return export_render.builtin_v58() if scope == "gw" else json.loads(json.dumps(scm_export.BUILTIN_SCM))


def seed_export_templates() -> None:
    """Pastikan template bawaan & preset ada (idempoten; tidak menimpa template yang sudah diubah admin)."""
    stamp = utc_now()
    with db() as conn:
        if not dbapi.table_exists(conn, "export_templates"):
            return
        have = {r["preset_key"] for r in conn.execute("SELECT preset_key FROM export_templates WHERE preset_key<>''")}
        rows = []
        for scope, (key, name) in BUILTIN_KEYS.items():
            if key not in have:
                d = export_schema.validate_definition(_builtin_definition(scope))
                rows.append((key, name, scope, 1, 1, d))
        for key, p in export_presets.PRESETS.items():
            if key not in have:
                rows.append((key, p["name"], "gw", 0, 0, export_schema.validate_definition(p["definition"])))
        for key, name, scope, builtin, default, d in rows:
            tid = uuid.uuid4().hex
            js = json.dumps(d, ensure_ascii=False)
            conn.execute("""INSERT INTO export_templates(id,name,scope,target,is_default,is_archived,is_builtin,preset_key,definition_json,
                            version,created_by,updated_by,created_at,updated_at) VALUES(?,?,?,'',?,0,?,?,?,1,'sistem','sistem',?,?)""",
                         (tid, name, scope, default, builtin, key, js, stamp, stamp))
            conn.execute("""INSERT INTO export_template_versions(template_id,version,name,definition_json,note,created_by,created_at)
                            VALUES(?,1,?,?,'Template awal','sistem',?)""", (tid, name, js, stamp))


def _tpl_row(conn: dbapi.Connection, tid: str) -> dbapi.Row:
    if not re.fullmatch(r"[0-9a-f]{32}", tid or ""):
        raise HTTPException(status_code=404, detail="Template tidak ditemukan.")
    r = conn.execute("SELECT * FROM export_templates WHERE id=?", (tid,)).fetchone()
    if r is None:
        raise HTTPException(status_code=404, detail="Template tidak ditemukan.")
    return r


def _tpl_public(r: dbapi.Row, with_def: bool = False) -> dict[str, Any]:
    out = {k: r[k] for k in ("id", "name", "scope", "target", "version", "preset_key", "created_by", "updated_by", "created_at", "updated_at")}
    out.update(is_default=bool(r["is_default"]), is_archived=bool(r["is_archived"]), is_builtin=bool(r["is_builtin"]))
    if with_def:
        out["definition"] = json.loads(r["definition_json"] or "{}")
    return out


def _scope_menu(scope: str) -> str:
    return "salaryModule" if scope == "gw" else "jntModule"


def _check_scope(scope: str) -> str:
    scope = str(scope or "").strip().lower()
    if scope not in ("gw", "scm"):
        raise HTTPException(status_code=400, detail="Lingkup template harus 'gw' (Gateway) atau 'scm'.")
    return scope


def _check_target(scope: str, target: Any) -> str:
    t = str(target or "").strip()
    if scope == "gw":
        t = t.upper()
        if t and not re.fullmatch(r"[A-Z0-9]{1,8}", t):
            raise HTTPException(status_code=400, detail="Kode Gateway tidak valid.")
    elif t and not re.fullmatch(r"[A-Za-z0-9_.~-]{1,80}", t):
        raise HTTPException(status_code=400, detail="ID proyek SCM tidak valid.")
    return t


def _validate_or_400(defn: Any) -> dict[str, Any]:
    try:
        return export_schema.validate_definition(defn)
    except export_schema.TemplateInvalid as exc:
        raise HTTPException(status_code=400, detail={"message": "Template tidak valid. Periksa bagian yang ditandai.", "errors": exc.errors})


def _template_name(v: Any) -> str:
    name = re.sub(r"\s+", " ", str(v or "")).strip()
    if not name or len(name) > 80:
        raise HTTPException(status_code=400, detail="Nama template wajib diisi (maksimal 80 karakter).")
    if name[:1] in "=+-@":
        raise HTTPException(status_code=400, detail="Nama template tidak boleh diawali = + - @.")
    return name


def resolve_template(conn: dbapi.Connection, scope: str, target: str, template_id: str | None = None) -> dbapi.Row:
    """Template yang dipakai: template_id bila diberikan; selain itu default target → default umum → bawaan."""
    if template_id:
        r = _tpl_row(conn, template_id)
        if r["scope"] != scope:
            raise HTTPException(status_code=400, detail="Template ini bukan untuk lingkup ekspor yang dipilih.")
        if r["is_archived"]:
            raise HTTPException(status_code=400, detail="Template sudah diarsipkan. Pulihkan dulu atau pilih template lain.")
        return r
    for sql, args in (("SELECT * FROM export_templates WHERE scope=? AND target=? AND is_default=1 AND is_archived=0", (scope, target)),
                      ("SELECT * FROM export_templates WHERE scope=? AND target='' AND is_default=1 AND is_archived=0", (scope,)),
                      ("SELECT * FROM export_templates WHERE scope=? AND is_builtin=1 ORDER BY created_at", (scope,))):
        r = conn.execute(sql + " LIMIT 1", args).fetchone()
        if r is not None:
            return r
    seed_export_templates()  # mis. setelah pemulihan cadangan lama
    r = conn.execute("SELECT * FROM export_templates WHERE scope=? AND is_builtin=1 LIMIT 1", (scope,)).fetchone()
    if r is None:
        raise HTTPException(status_code=500, detail="Template bawaan tidak ditemukan.")
    return r


def _save_version(conn: dbapi.Connection, tid: str, version: int, name: str, js: str, note: str, actor: dict) -> None:
    conn.execute("""INSERT INTO export_template_versions(template_id,version,name,definition_json,note,created_by,created_at)
                    VALUES(?,?,?,?,?,?,?)""", (tid, version, name, js, note[:200], actor.get("username", ""), utc_now()))


def _audit_tpl(conn, actor, action: str, r_or_id: Any, **extra) -> None:
    if isinstance(r_or_id, dbapi.Row):
        extra = {"template_id": r_or_id["id"], "name": r_or_id["name"], "scope": r_or_id["scope"], "target": r_or_id["target"],
                 "version": r_or_id["version"], **extra}
    write_audit(conn, actor, action, extra)


# ------------------------------------------------------------------ data ekspor
def _period(month: str | None, date_from: str | None, date_to: str | None) -> tuple[list[str], str | None, str | None]:
    for label, value in (("date_from", date_from), ("date_to", date_to)):
        if value and not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
            raise HTTPException(status_code=400, detail=f"{label} harus YYYY-MM-DD.")
    if date_from or date_to:
        date_from, date_to = date_from or date_to, date_to or date_from
        if date_from > date_to:
            raise HTTPException(status_code=400, detail="Tanggal awal tidak boleh setelah tanggal akhir.")
        return _gw_months_between(date_from[:7], date_to[:7]), date_from, date_to
    month = month or datetime.now(_wib_tz()).strftime("%Y-%m")
    if not re.fullmatch(r"\d{4}-(0[1-9]|1[0-2])", month):
        raise HTTPException(status_code=400, detail="Parameter month harus YYYY-MM.")
    return [month], None, None


def _gw_inputs(conn: dbapi.Connection, gw: str, months: list[str], progress: Any = None) -> dict[str, Any]:
    gwdef = _absensi_doc(conn, "config--gwdef") or {}
    gw_shifts = list(GW_DEFAULT_SHIFTS.get(gw, []))
    gw_name = f"Gateway {gw}"
    for g in (gwdef.get("list") if isinstance(gwdef, dict) else None) or []:
        if isinstance(g, dict) and str(g.get("code") or "") == gw:
            gw_shifts = [str(x).upper() for x in (g.get("shifts") or [])] or gw_shifts
            gw_name = gateway_label(str(g.get("name") or gw_name))
    projects = _gw_projects(conn, gw, months, gw_name)
    if progress:
        progress.set_total(len(projects), "proyek")
    docs = {}
    for p in projects:
        docs[(p["prefix"], p["bulan"])] = gw_export.load_attendance_doc(conn, p["prefix"], p["bulan"])
        if progress:
            progress.tick()
    masters = {p["prefix"]: (_absensi_master_list(conn, p["prefix"]) or []) for p in projects}
    return {"gw_name": gw_name, "gw_shifts": gw_shifts, "projects": projects, "docs": docs, "masters": masters,
            "central": _central_by_nik(conn), "aliases": _alias_map(conn, "gw", gw)}


def _scm_inputs(conn: dbapi.Connection, actor: dict, pid: str) -> dict[str, Any]:
    if not project_store.rows_enabled(conn):
        raise HTTPException(status_code=409, detail="Data SCM belum dipindahkan ke penyimpanan baru. Buka modul SCM sekali lalu ulangi.")
    row = conn.execute("SELECT id, site FROM projects WHERE module='jnt' AND id=?", (pid,)).fetchone()
    if row is None or not site_allowed(actor, row["site"]):
        raise HTTPException(status_code=404, detail="Proyek SCM tidak ditemukan.")
    p = project_store.scm_compose_project(conn, pid, None)
    return {"projects": {pid: p}, "name": str(p.get("name") or pid), "start": str(p.get("start") or "")[:10],
            "end": str(p.get("end") or "")[:10], "central": _central_by_nik(conn), "aliases": _alias_map(conn, "scm", pid)}


def _mask(field: str, value: Any) -> str:
    return mask_field("bank_account_number" if field == "no_rekening" else "phone_number", value)


def _build(conn: dbapi.Connection, actor: dict, scope: str, target: str, defn: dict, month: str | None,
           date_from: str | None, date_to: str | None, progress: Any = None) -> tuple[bytes, dict, str]:
    gen_at, gen_by = datetime.now(_wib_tz()), actor.get("username") or ""
    if scope == "gw":
        months, date_from, date_to = _period(month, date_from, date_to)
        if progress:
            progress.stage(1, 4, "Mengumpulkan data absensi")
        inp = _gw_inputs(conn, target, months, progress)
        if not inp["projects"]:
            raise HTTPException(status_code=404, detail=f"Tidak ada proyek {inp['gw_name']} pada periode yang dipilih.")
        try:
            body, stats = gw_export.build_gw_workbook(
                gw_code=target, gw_name=inp["gw_name"], gw_shifts=inp["gw_shifts"], projects=inp["projects"], docs=inp["docs"],
                masters=inp["masters"], central=inp["central"], months=months, date_from=date_from, date_to=date_to,
                generated_at=gen_at, generated_by=gen_by, definition=defn, aliases=inp["aliases"], mask=_mask, progress=progress)
        except gw_export.NoAttendanceData:
            raise HTTPException(status_code=404, detail=f"Data absensi {inp['gw_name']} tidak ditemukan pada periode yang dipilih.")
        period = f"{date_from}_sd_{date_to}" if date_from else months[0]
        label = re.sub(r"[^A-Za-z0-9]+", "-", inp["gw_name"]).strip("-")
        return body, stats, f"ABSENSI-{label}-{period}.xlsx"
    if progress:
        progress.stage(1, 4, "Mengumpulkan data absensi", items=1, unit="proyek")
    inp = _scm_inputs(conn, actor, target)
    if progress:
        progress.tick()
    if month and not (date_from or date_to):
        months, _, _ = _period(month, None, None)
        y, m = int(months[0][:4]), int(months[0][5:7])
        date_from, date_to = f"{months[0]}-01", f"{months[0]}-{calendar.monthrange(y, m)[1]:02d}"
    elif date_from or date_to:
        _, date_from, date_to = _period(None, date_from, date_to)
    else:
        date_from, date_to = inp["start"], inp["end"]
        if not (date_from and date_to):
            raise HTTPException(status_code=400, detail="Pilih bulan atau rentang tanggal.")
    try:
        body, stats = scm_export.build_scm_workbook(projects=inp["projects"], central=inp["central"], date_from=date_from,
                                                    date_to=date_to, definition=defn, generated_at=gen_at, generated_by=gen_by,
                                                    aliases=inp["aliases"], mask=_mask, title=inp["name"], progress=progress)
    except export_render.NoAttendanceData:
        raise HTTPException(status_code=404, detail=f"Data absensi {inp['name']} tidak ditemukan pada periode yang dipilih.")
    label = re.sub(r"[^A-Za-z0-9]+", "-", inp["name"]).strip("-") or "SCM"
    return body, stats, f"ABSENSI-SCM-{label}-{date_from}_sd_{date_to}.xlsx"


def _sample_build(scope: str, defn: dict, month: str) -> bytes:
    """Contoh berisi data rekaan (tanpa data karyawan asli) untuk pratinjau/unduh contoh."""
    y, m = int(month[:4]), int(month[5:7])
    nd = calendar.monthrange(y, m)[1]
    people = [("3500000000000001", "CONTOH SATU", "R"), ("3500000000000002", "CONTOH DUA", "R"), ("3500000000000003", "CONTOH TIGA", "P"),
              ("3500000000000004", "CONTOH EMPAT", "P"), ("", "Contoh Tanpa NIK", "P")]
    records = []
    for i, (nik, nama, tipe) in enumerate(people):
        for d in range(1, nd + 1):
            if (d + i) % 7 == 0:
                continue
            jam = "07:00" if (d + i) % 3 else "19:00"
            code = "A" if jam == "07:00" else "B"
            rec = {"nik": nik, "date": f"{month}-{d:02d}", "jam": jam, "code": code, "shift_name": "PAGI" if code == "A" else "MALAM",
                   "basis": "Contoh", "tipe": tipe, "projects": ["Proyek Contoh"], "flags": [], "status": "H" if d % 9 else "I"}
            if scope == "scm":
                rec["code"] = rec["status"]
            if tipe == "R" and d % 5 == 0:
                rec["jam_out"] = "21:00"
            if not nik:
                rec["nama_absen"] = nama
            records.append(rec)
    masters = {"contoh": [{"nik": n, "nama": nm, "catatan": "PROCESSING" if t == "R" else "PHL", "tipe": t, "doj": "2025-01-02"}
                          for n, nm, t in people if n]}
    data = export_render.prepare(records, {"excluded_override": 0, "duplicates_merged": 0}, projects=[
        {"nama": "Proyek Contoh", "site": "", "bulan": month, "prefix": "contoh"}], masters=masters,
        central={n: {"nama": nm, "doj": "2025-01-02", "no_rekening": "1234567890"} for n, nm, _ in people if n}, months=[month],
        date_from=None, date_to=None, gw_code="CONTOH", gw_name="Gateway CONTOH" if scope == "gw" else "Proyek Contoh",
        generated_at=datetime.now(_wib_tz()), generated_by="contoh", use_aliases=False)
    body, _ = export_render.render(defn, data, mask=_mask)
    return body


def _mask_preview_value(v: Any) -> Any:
    if isinstance(v, str) and re.fullmatch(r"\d{12,20}", v):
        return v[:4] + "•" * (len(v) - 8) + v[-4:]
    return v


def workbook_preview(body: bytes, max_rows: int = TEMPLATE_PREVIEW_ROWS) -> list[dict[str, Any]]:
    """Ringkas workbook untuk pratinjau HTML: judul, header, ±10 baris data pertama, rekap. NIK/rekening disamarkan."""
    from openpyxl import load_workbook as _lw
    from openpyxl.utils import get_column_letter as L
    wb = _lw(BytesIO(body))
    out = []
    for ws in wb.worksheets:
        max_col = min(ws.max_column, 60)
        data_start = 8 if ws.freeze_panes and ws.freeze_panes != "A2" else 2
        rows_idx = list(range(1, min(ws.max_row, data_start - 1) + 1))
        data_rows = list(range(data_start, ws.max_row + 1))
        body_rows = [r for r in data_rows if isinstance(ws.cell(r, 1).value, (int, float))][:max_rows]
        tail = [r for r in data_rows if isinstance(ws.cell(r, 1).value, str) and str(ws.cell(r, 1).value).isupper()][:8]
        pick = rows_idx + body_rows + [r for r in tail if r not in body_rows]
        merged = []
        for m in ws.merged_cells.ranges:
            if m.min_row in pick:
                merged.append([m.min_row, m.min_col, m.max_row, min(m.max_col, max_col)])
        cells = []
        for r in pick:
            row = []
            for c in range(1, max_col + 1):
                cell = ws.cell(r, c)
                v = cell.value
                if hasattr(v, "strftime"):
                    v = v.strftime("%d/%m/%Y")
                fill = cell.fill.fgColor.rgb if cell.fill and cell.fill.fill_type == "solid" and isinstance(cell.fill.fgColor.rgb, str) else ""
                row.append({"v": _mask_preview_value(v), "f": fill[-6:] if fill else "", "b": bool(cell.font and cell.font.b)})
            cells.append({"r": r, "c": row})
        out.append({"name": ws.title, "cols": [L(c) for c in range(1, max_col + 1)],
                    "widths": [round(ws.column_dimensions[L(c)].width or 8.43, 1) for c in range(1, max_col + 1)],
                    "rows": cells, "merged": merged, "total_rows": ws.max_row})
    return out


# ------------------------------------------------------------------ padanan nama
def _mask_nik_short(v: str) -> str:
    return (v[:4] + "•" * (len(v) - 8) + v[-4:]) if len(v) > 8 else "•" * len(v)


_TPL_VIEW = (("salaryModule", "jntModule", "export_template"), "view")
_TPL_EDIT = ("export_template", "edit")
