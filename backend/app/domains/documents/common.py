"""Aturan bersama dokumen PKWT/PKHL/BPJS: status masa berlaku, data tanpa karyawan, halaman pengecekan."""
from __future__ import annotations

import re
import uuid
from datetime import datetime, timedelta
from typing import Any

from app.core import dbcompat as dbapi
from app.core.database import db, utc_now
from app.core.files import safe_filename
from app.domains.auth.service import _json_dict, _wib_today, actor_access, actor_sites, deny, site_allowed, site_scope_clause
from app.domains.employees.profile import mask_employee, validate_https_link, validate_kpj
from app.domains.employees.records import CONTRACT_REMIND_DAYS
from app.domains.projects.module_store import EMPLOYEE_STATUSES, _valid_date_text


# ---------------------------------------------------------------------------
# Kontrak & dokumen: PKWT (kontrak berjangka, beberapa per orang) dan PKHL (perjanjian harian lepas)
# ---------------------------------------------------------------------------
def _add_years(d: str, years: int) -> str:
    try:
        dt = datetime.strptime(d, "%Y-%m-%d")
    except ValueError:
        return ""
    try:
        return dt.replace(year=dt.year + years).strftime("%Y-%m-%d")
    except ValueError:  # 29 Feb
        return dt.replace(year=dt.year + years, day=28).strftime("%Y-%m-%d")


def _add_days(d: str, days: int) -> str:
    return (datetime.strptime(d, "%Y-%m-%d") + timedelta(days=days)).strftime("%Y-%m-%d")


def _pick_current(docs: list[dict[str, Any]], start_key: str, end_key: str, today: str) -> dict[str, Any] | None:
    """Dokumen 'berlaku': yang masa berlakunya mencakup hari ini, lalu yang berakhir paling akhir, lalu yang terbaru diunggah."""
    if not docs:
        return None
    covering = [d for d in docs if (d.get(start_key) or "0000") <= today and (not d.get(end_key) or d[end_key] >= today) and (d.get(start_key) or d.get(end_key))]
    if covering:
        return max(covering, key=lambda d: (d.get(start_key) or "", d["created_at"]))
    dated = [d for d in docs if d.get(end_key)]
    if dated:
        return max(dated, key=lambda d: (d[end_key], d["created_at"]))
    return max(docs, key=lambda d: d["created_at"])


def contract_state(end_date: str, today: str | None = None) -> str:
    """'' | 'soon' (berakhir ≤ CONTRACT_REMIND_DAYS hari) | 'expired'."""
    if not end_date:
        return ""
    today = today or _wib_today()
    if end_date < today:
        return "expired"
    return "soon" if end_date <= _add_days(today, CONTRACT_REMIND_DAYS) else ""


def pkwt_info_map(conn: dbapi.Connection, today: str | None = None) -> dict[str, dict[str, Any]]:
    from app.domains.documents.dedupe import _duplicate_groups  # impor tertunda (hindari impor melingkar)
    today = today or _wib_today()
    groups: dict[str, list[dict[str, Any]]] = {}
    for r in conn.execute("SELECT * FROM pkwt_contracts WHERE is_deleted=0 ORDER BY created_at").fetchall():
        groups.setdefault(r["employee_id"], []).append(dict(r))
    dup_count: dict[str, int] = {}
    for g in _duplicate_groups(conn, "pkwt"):
        dup_count[g[0]["employee_id"]] = dup_count.get(g[0]["employee_id"], 0) + len(g) - 1
    out = {}
    for emp_id, docs in groups.items():
        cur = _pick_current(docs, "start_date", "end_date", today)
        starts = [d["start_date"] for d in docs if d["start_date"]]
        ends = [d["end_date"] for d in docs if d["end_date"]]
        first, last = (min(starts) if starts else ""), (max(ends) if ends else "")
        alerts = []
        state = contract_state(cur.get("end_date", "")) if cur else ""
        if state:
            alerts.append(state)
        if first and last:
            if last > _add_years(first, 5):
                alerts.append("limit_exceeded")
            elif last > _add_days(_add_years(first, 5), -183):
                alerts.append("limit_near")
        undated = sum(1 for d in docs if not d["start_date"] or not d["end_date"])
        if undated:
            alerts.append("no_dates")
        if dup_count.get(emp_id):
            alerts.append("duplicate")
        comp_due = [d for d in docs if d["end_date"] and d["end_date"] < today and d["compensation_amount"] is None]
        if comp_due:
            alerts.append("compensation_due")
        out[emp_id] = {"current": cur, "count": len(docs), "first_start": first, "last_end": last,
                       "limit_until": _add_years(first, 5) if first else "", "alerts": alerts, "compensation_due": len(comp_due),
                       "undated_count": undated, "duplicate_count": dup_count.get(emp_id, 0)}
    return out


def pkhl_info_map(conn: dbapi.Connection, today: str | None = None) -> dict[str, dict[str, Any]]:
    from app.domains.documents.dedupe import _duplicate_groups  # impor tertunda (hindari impor melingkar)
    today = today or _wib_today()
    groups: dict[str, list[dict[str, Any]]] = {}
    for r in conn.execute("""SELECT id, employee_id, contract_number, original_name, link_url, valid_from, valid_until, created_at,
            date_source, read_status, read_note, renewal_decision, renewal_note FROM pkhl_documents WHERE is_deleted=0 ORDER BY created_at""").fetchall():
        groups.setdefault(r["employee_id"], []).append(dict(r))
    dup_count: dict[str, int] = {}
    for g in _duplicate_groups(conn, "pkhl"):
        dup_count[g[0]["employee_id"]] = dup_count.get(g[0]["employee_id"], 0) + len(g) - 1
    out = {}
    for emp_id, docs in groups.items():
        cur = _pick_current(docs, "valid_from", "valid_until", today)
        state = contract_state(cur.get("valid_until", "")) if cur else ""
        out[emp_id] = {"current": cur, "count": len(docs), "state": state,
                       "no_dates": not (cur.get("valid_from") and cur.get("valid_until")),
                       "undated_count": sum(1 for d in docs if not (d["valid_from"] and d["valid_until"])),
                       "duplicate_count": dup_count.get(emp_id, 0)}
    return out


def _pkhl_public(info: dict[str, Any] | None) -> dict[str, Any] | None:
    if not info or not info.get("current"):
        return None
    doc = info["current"]
    return {"id": doc["id"], "kind": "link" if doc["link_url"] else "pdf", "link_url": doc["link_url"],
            "contract_number": doc["contract_number"], "original_name": doc["original_name"],
            "valid_from": doc["valid_from"], "valid_until": doc["valid_until"], "count": info["count"], "state": info["state"],
            "created_at": doc["created_at"], "undated_count": info.get("undated_count", 0), "duplicate_count": info.get("duplicate_count", 0),
            "date_source": doc.get("date_source", ""), "read_status": doc.get("read_status", ""), "read_note": doc.get("read_note", ""),
            "days_left": _days_left(doc["valid_until"])}


def _pkwt_public(info: dict[str, Any] | None) -> dict[str, Any] | None:
    if not info or not info.get("current"):
        return None
    c = info["current"]
    return {"id": c["id"], "kind": "pdf" if c["stored_name"] and not c["link_url"] else "link", "link_url": c["link_url"],
            "contract_number": c["contract_number"], "start_date": c["start_date"], "end_date": c["end_date"],
            "original_name": c["original_name"], "count": info["count"], "first_start": info["first_start"],
            "last_end": info["last_end"], "limit_until": info["limit_until"], "alerts": info["alerts"],
            "compensation_due": info["compensation_due"], "updated_at": c["updated_at"],
            "undated_count": info.get("undated_count", 0), "duplicate_count": info.get("duplicate_count", 0),
            "date_source": c.get("date_source", ""), "read_status": c.get("read_status", ""), "read_note": c.get("read_note", ""),
            "days_left": _days_left(c["end_date"])}


def _days_left(end: Any) -> int | None:
    if not end or not _valid_date_text(str(end)):
        return None
    try:
        return (datetime.strptime(str(end), "%Y-%m-%d").date() - datetime.strptime(_wib_today(), "%Y-%m-%d").date()).days
    except ValueError:
        return None


ORPHAN_EXPECTED_TYPE = {"pkwt": "Reguler", "pkhl": "PHL", "bpjs": None}
SCOPE_MENU = {"bpjs": "bpjs", "pkwt": "pkwt", "pkhl": "pkhl"}
IMPORT_AUDIT_ACTION = {"pkwt": "pkwt_links_imported", "pkhl": "pkhl_links_imported", "bpjs": "bpjs_kpj_imported"}
UNASSIGNED_SITE = "__UNASSIGNED__"


def record_import_orphans(conn: dbapi.Connection, scope: str, rows: list[tuple[str, str]], source_file: str) -> None:
    now = utc_now()
    for nik, value in rows:
        conn.execute("""INSERT INTO import_orphans(id,scope,nik,value,source_file,created_at,updated_at) VALUES(?,?,?,?,?,?,?)
            ON CONFLICT(scope,nik) DO UPDATE SET value=excluded.value, source_file=excluded.source_file,
            created_at=excluded.created_at, updated_at=excluded.updated_at""",
                     (str(uuid.uuid4()), scope, nik, value, source_file, now, now))


def clear_import_orphans(conn: dbapi.Connection, scope: str, niks: list[str]) -> None:
    for nik in niks:
        conn.execute("DELETE FROM import_orphans WHERE scope=? AND nik=?", (scope, nik))


def _scope_access(actor: dict[str, Any], scope: str) -> str:
    """Level akses (none/view/edit) akun untuk menu milik scope."""
    return actor_access(actor).get(SCOPE_MENU[scope], "none")


def _require_scope_edit(actor: dict[str, Any], scope: str, request: Any = None) -> None:
    if _scope_access(actor, scope) != "edit":
        raise deny(actor, request, "Akun Anda tidak memiliki akses Edit untuk menu ini.")


def _search_clause(q: str, alias: str = "e.") -> tuple[str, list[Any]]:
    """Pencarian: nama/perusahaan/site/posisi (sebagian), data penting (NIK/HP/BPJS) hanya bila nilainya sama persis.
    Dengan begitu nilai yang disamarkan tidak dapat ditebak digit demi digit lewat pencarian."""
    q = q.strip()
    parts = [f"{alias}employee_name LIKE ?", f"{alias}company_name LIKE ?", f"{alias}site_name LIKE ?", f"{alias}employment_type LIKE ?"]
    params: list[Any] = [f"%{q}%"] * 4
    digits = re.sub(r"\D", "", q)
    if digits and len(digits) >= 6:
        parts += [f"{alias}nik=?", f"REPLACE({alias}phone_number,' ','')=?", f"{alias}bpjs_number=?"]
        params += [digits, digits, digits]
    return "(" + " OR ".join(parts) + ")", params


def _employee_filters(scope: str, q: str | None, emp_status: str | None, site: str | None, actor: dict[str, Any] | None = None) -> tuple[list[str], list[Any]]:
    clauses: list[str] = []; params: list[Any] = []
    expected = ORPHAN_EXPECTED_TYPE.get(scope)
    if expected:
        clauses.append("e.employment_type=?"); params.append(expected)
    if emp_status in EMPLOYEE_STATUSES:
        clauses.append("e.employment_status=?"); params.append(emp_status)
    if site == UNASSIGNED_SITE:
        clauses.append("TRIM(COALESCE(e.site_name,''))=''")
    elif site:
        clauses.append("e.site_name=? COLLATE NOCASE"); params.append(site.strip())
    if q:
        c, p = _search_clause(q)
        clauses.append(c); params.extend(p)
    sc, sp = site_scope_clause(actor)
    if sc:
        clauses.append(sc); params.extend(sp)
    return clauses, params


def _site_options(conn: dbapi.Connection, scope: str, emp_status: str | None, actor: dict[str, Any] | None = None) -> dict[str, Any]:
    """Daftar site untuk dropdown beserta jumlah karyawan (menurut jenis & status, tanpa filter lain)."""
    clauses, params = _employee_filters(scope, None, emp_status, None, actor)
    where = (" WHERE " + " AND ".join(clauses)) if clauses else ""
    counts: dict[str, int] = {}; unassigned = 0
    for r in conn.execute(f"SELECT e.site_name AS s, COUNT(*) AS n FROM employees e{where} GROUP BY e.site_name", params).fetchall():
        name = (r["s"] or "").strip()
        if name: counts[name] = counts.get(name, 0) + r["n"]
        else: unassigned += r["n"]
    for r in conn.execute("SELECT name FROM employee_sites").fetchall():
        if site_allowed(actor, r["name"]):
            counts.setdefault(r["name"], 0)
    sites = [{"name": n, "count": c} for n, c in sorted(counts.items(), key=lambda kv: kv[0].lower())]
    return {"sites": sites, "unassigned": unassigned}


def _last_import(conn: dbapi.Connection, scope: str) -> dict[str, Any] | None:
    r = conn.execute("SELECT at, username, detail FROM audit_log WHERE action=? ORDER BY id DESC LIMIT 1", (IMPORT_AUDIT_ACTION[scope],)).fetchone()
    if not r:
        return None
    d = _json_dict(r["detail"])
    return {"at": r["at"], "by": r["username"], "file": d.get("filename", ""), "updated": d.get("updated", 0), "unmatched": d.get("unmatched", 0)}


def _mask_person(d: dict[str, Any]) -> dict[str, Any]:
    """Samarkan data penting. Nilai lengkap hanya lewat /api/v1/employees/reveal."""
    return mask_employee(d)


def _orphan_item(conn: dbapi.Connection, scope: str, r: dbapi.Row) -> dict[str, Any]:
    expected = ORPHAN_EXPECTED_TYPE[scope]
    emps = conn.execute("SELECT id, employee_name, employment_type, employment_status, phone_number, site_name FROM employees WHERE nik=? AND nik<>''", (r["nik"],)).fetchall()
    item = {"id": r["id"], "nik": r["nik"], "value": r["value"], "source_file": r["source_file"], "created_at": r["created_at"],
            "updated_at": (r["updated_at"] if "updated_at" in r.keys() else "") or r["created_at"],
            "employee_id": "", "employee_name": "", "employment_type": "", "employment_status": "", "phone_number": "", "site_name": ""}
    if not emps:
        item["reason"], item["reason_label"] = "not_registered", "Orang tidak terdaftar di Master Data"
    elif len(emps) > 1:
        item["reason"], item["reason_label"] = "duplicate", "NIK ganda di Master Data"
    else:
        e = emps[0]
        item.update(employee_id=e["id"], employee_name=e["employee_name"], employment_type=e["employment_type"],
                    employment_status=e["employment_status"], phone_number=e["phone_number"] or "", site_name=e["site_name"] or "")
        if expected and e["employment_type"] != expected:
            item["reason"], item["reason_label"] = "wrong_type", f"Terdaftar sebagai {e['employment_type']}, bukan {expected}"
        else:
            item["reason"], item["reason_label"] = "now_registered", "Orang sekarang sudah terdaftar — terapkan data"
    return item


def _orphan_items(conn: dbapi.Connection, scope: str, q: str | None, site: str | None = None, actor: dict[str, Any] | None = None) -> list[dict[str, Any]]:
    items = []
    scoped = actor_sites(actor) is not None
    for r in conn.execute("SELECT * FROM import_orphans WHERE scope=? ORDER BY COALESCE(NULLIF(updated_at,''), created_at) DESC, nik", (scope,)).fetchall():
        it = _orphan_item(conn, scope, r)
        if q and q.lower() not in f"{r['value']} {r['source_file']} {it['employee_name']}".lower() and re.sub(r"\D", "", q) != r["nik"]:
            continue
        # V54: akun yang dibatasi site hanya melihat data yang orangnya ada di site-nya.
        if scoped and not (it["employee_id"] and site_allowed(actor, it["site_name"])):
            continue
        if site and it["employee_id"]:
            s = (it["site_name"] or "").strip()
            if (site == UNASSIGNED_SITE and s) or (site != UNASSIGNED_SITE and s.lower() != site.strip().lower()):
                continue
        items.append(it)
    return items


def _check_payload(scope: str, q: str | None, status: str, mode: str, site: str | None = None, actor: dict[str, Any] | None = None) -> dict[str, Any]:
    """mode=missing: karyawan belum ada data; mode=flagged: ditandai manual 'perlu dicek'. Data penting selalu disamarkan.

    V54: juga mengembalikan
      - undetermined: karyawan aktif berposisi 'Belum ditentukan' (tidak masuk PKWT maupun PKHL),
      - mismatch: dokumen tidak sesuai posisi (PHL masih punya PKWT / Reguler punya PKHL),
      - alerts: kontrak habis/hampir habis (dan aturan 21 hari untuk PKHL).
    """
    from app.domains.exports.service import mask_value  # impor tertunda (hindari impor melingkar)
    base, params = _employee_filters(scope, q, status, site, actor)
    if scope == "pkwt":
        empty = "NOT EXISTS (SELECT 1 FROM pkwt_contracts d WHERE d.employee_id=e.id AND d.is_deleted=0)"
    elif scope == "pkhl":
        empty = "NOT EXISTS (SELECT 1 FROM pkhl_documents d WHERE d.employee_id=e.id AND d.is_deleted=0)"
    else:
        empty = "TRIM(COALESCE(e.bpjs_number,''))=''"
    flag = f"e.{scope}_check=1"
    cols = (f"e.id, e.employee_name, e.nik, e.company_name, e.site_name, e.employment_type, e.employment_status, e.phone_number, "
            f"e.updated_at, e.created_at, e.join_date, e.{scope}_check AS flagged, e.{scope}_check_note AS flag_note")
    with db() as conn:
        def run(extra: str, clauses_override: list[str] | None = None, params_override: list[Any] | None = None):
            clauses = (clauses_override if clauses_override is not None else base) + ([extra] if extra else [])
            w = (" WHERE " + " AND ".join(clauses)) if clauses else ""
            return [dict(r) for r in conn.execute(f"SELECT {cols} FROM employees e{w} ORDER BY e.employee_name COLLATE NOCASE",
                                                  params_override if params_override is not None else params).fetchall()]
        missing = run(empty)
        flagged_total = len(run(flag))
        employees = run(flag) if mode == "flagged" else missing
        orphans = _orphan_items(conn, scope, q, site, actor)
        options = _site_options(conn, scope, status, actor)
        last_import = _last_import(conn, scope)
        undetermined: list[dict[str, Any]] = []
        mismatch: list[dict[str, Any]] = []
        alerts: list[dict[str, Any]] = []
        if scope in ("pkwt", "pkhl"):
            ub, up = _employee_filters("bpjs", q, status, site, actor)  # tanpa filter posisi
            undetermined = run("e.employment_type='Belum ditentukan'", ub, up)
            if scope == "pkwt":
                mismatch = run("e.employment_type<>'Reguler' AND EXISTS (SELECT 1 FROM pkwt_contracts d WHERE d.employee_id=e.id AND d.is_deleted=0)", ub, up)
                info = pkwt_info_map(conn)
                for e in run("", base, params):
                    i = info.get(e["id"])
                    if i and any(a in i["alerts"] for a in ("expired", "soon", "limit_exceeded", "limit_near", "compensation_due")):
                        alerts.append({**e, "pkwt": _pkwt_public(i)})
            else:
                mismatch = run("e.employment_type<>'PHL' AND EXISTS (SELECT 1 FROM pkhl_documents d WHERE d.employee_id=e.id AND d.is_deleted=0)", ub, up)
                info = pkhl_info_map(conn)
                for e in run("", base, params):
                    i = info.get(e["id"])
                    if i and i["state"]:
                        alerts.append({**e, "pkhl": _pkhl_public(i)})
    missing_ids = {e["id"] for e in missing}
    for e in employees:
        e["no_data"] = e["id"] in missing_ids
    for lst in (employees, undetermined, mismatch, alerts):
        for e in lst:
            _mask_person(e)
    for o in orphans:
        o["nik"] = mask_value(o["nik"]); o["phone_number"] = mask_value(o["phone_number"])
        if scope == "bpjs": o["value"] = mask_value(o["value"])
    return {"employees": employees, "orphans": orphans, "undetermined": undetermined, "mismatch": mismatch, "alerts": alerts,
            **options, "last_import": last_import,
            "counts": {"missing": len(missing), "orphans": len(orphans), "flagged": flagged_total, "undetermined": len(undetermined),
                       "mismatch": len(mismatch), "alerts": len(alerts)}}


def _validate_orphan_value(scope: str, value: Any) -> str:
    if scope == "bpjs":
        return validate_kpj(value, required=True)
    return validate_https_link(value, 2000 if scope == "pkwt" else 1000)


def _apply_orphan(conn: dbapi.Connection, scope: str, nik: str, value: str, source_file: str, actor: dict[str, Any] | None = None) -> dict[str, Any] | None:
    """Pasang data ke karyawan jika NIK cocok tepat satu orang dengan jenis yang sesuai. None bila belum bisa."""
    from app.domains.bpjs.service import _set_bpjs  # impor tertunda (hindari impor melingkar)
    from app.domains.pkhl.service import _add_pkhl_document  # impor tertunda (hindari impor melingkar)
    from app.domains.pkwt.service import _add_pkwt_contract  # impor tertunda (hindari impor melingkar)
    expected = ORPHAN_EXPECTED_TYPE[scope]
    sql, args = "SELECT * FROM employees WHERE nik=? AND nik<>''", [nik]
    if expected:
        sql += " AND employment_type=?"; args.append(expected)
    emps = conn.execute(sql, args).fetchall()
    if len(emps) != 1:
        return None
    emp = emps[0]; src = safe_filename(source_file or "Edit manual")
    if scope == "pkwt":
        _add_pkwt_contract(conn, actor, emp, link_url=value, source=src, notes="Diterapkan dari halaman Pengecekan")
    elif scope == "pkhl":
        _add_pkhl_document(conn, actor, emp, link_url=value, source=src, notes="Diterapkan dari halaman Pengecekan", skip_same_link=True)
    else:
        if conn.execute("SELECT 1 FROM employees WHERE bpjs_number=? AND id<>?", (value, emp["id"])).fetchone():
            return None
        _set_bpjs(conn, actor, emp, value, "Diterapkan dari halaman Pengecekan")
    return {"employee_id": emp["id"], "employee_name": emp["employee_name"]}


def _overview_filters(scope: str, q: str | None, emp_status: str | None, site: str | None, check: bool, actor: dict[str, Any] | None = None) -> tuple[str, list[Any]]:
    clauses, params = _employee_filters(scope, q, emp_status, site, actor)
    if check:
        clauses.append(f"e.{scope}_check=1")
    return ((" WHERE " + " AND ".join(clauses)) if clauses else ""), params
