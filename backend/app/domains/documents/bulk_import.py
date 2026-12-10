"""Impor massal tautan PKWT/PKHL (pratinjau + persetujuan)."""
from __future__ import annotations

import re
from typing import Any

from fastapi import HTTPException, Request, UploadFile
from starlette.concurrency import run_in_threadpool

from app.core import dbcompat as dbapi
from app.core.database import db
from app.core.files import safe_filename
from app.domains.auth.service import principal_of, site_allowed, write_audit
from app.domains.bpjs.service import _is_true, _masked_plan, _read_upload, _xlsx_rows
from app.domains.documents.common import (
    IMPORT_AUDIT_ACTION,
    clear_import_orphans,
    pkhl_info_map,
    pkwt_info_map,
    record_import_orphans,
)
from app.domains.employees.records import _doc_cols, _find_same_doc, _merge_fill, link_key
from app.domains.pkhl.service import _add_pkhl_document
from app.domains.pkwt.service import _add_pkwt_contract
from app.domains.projects.module_store import _valid_date_text

# ---------- Impor massal PKWT / PKHL (pratinjau + persetujuan) ----------
DOC_IMPORT_SPEC = {
    "pkwt": {"sheet": "LOG_PKWT", "link": "LINK PDF PKWT", "type": "Reguler", "limit": 2000,
             "optional": {"number": "NOMOR PKWT", "start": "TANGGAL MULAI", "end": "TANGGAL BERAKHIR"}},
    "pkhl": {"sheet": "LOG_PKHL", "link": "LINK PDF PKHL", "type": "PHL", "limit": 1000,
             "optional": {"number": "NOMOR PKHL", "start": "TANGGAL MULAI", "end": "TANGGAL BERAKHIR"}},
}


def _norm_date_cell(v: str) -> str:
    v = (v or "").strip()
    if not v:
        return ""
    if _valid_date_text(v[:10]):
        return v[:10]
    m = re.fullmatch(r"(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})", v)
    if m:
        cand = f"{m.group(3)}-{int(m.group(2)):02d}-{int(m.group(1)):02d}"
        if _valid_date_text(cand):
            return cand
    return "?" + v


def plan_doc_import(conn: dbapi.Connection, scope: str, records: list[dict[str, Any]], actor: dict[str, Any] | None = None) -> dict[str, Any]:
    spec = DOC_IMPORT_SPEC[scope]
    rows: list[dict[str, Any]] = []
    by_nik: dict[str, dict[str, Any]] = {}; conflicted: set[str] = set()
    for rec in records:
        nik, link = rec.get("nik", ""), rec.get("link", "")
        base = {"row": rec.get("_row"), "nik": nik, "link": link, "number": rec.get("number", ""),
                "start": _norm_date_cell(rec.get("start", "")), "end": _norm_date_cell(rec.get("end", ""))}
        if rec.get("_auto"):
            base["auto_read"] = rec["_auto"]
        if rec.get("_auto_error"):
            rows.append({**base, "action": "invalid", "reason": rec["_auto_error"]}); continue
        if not re.fullmatch(r"\d{16}", nik):
            rows.append({**base, "action": "invalid", "reason": "NIK harus 16 digit"}); continue
        if not re.match(r"^https://", link, re.I) or len(link) > spec["limit"] or re.search(r"\s", link):
            rows.append({**base, "action": "invalid", "reason": "Tautan harus https:// tanpa spasi"}); continue
        if base["start"].startswith("?") or base["end"].startswith("?"):
            rows.append({**base, "action": "invalid", "reason": "Tanggal tidak dikenali (pakai YYYY-MM-DD atau DD/MM/YYYY)"}); continue
        if base["start"] and base["end"] and base["end"] < base["start"]:
            rows.append({**base, "action": "invalid", "reason": "Tanggal berakhir sebelum tanggal mulai"}); continue
        if nik in by_nik and by_nik[nik]["link"] != link:
            conflicted.add(nik)
        by_nik.setdefault(nik, base)
    info = pkwt_info_map(conn) if scope == "pkwt" else pkhl_info_map(conn)
    for nik, rec in by_nik.items():
        if nik in conflicted:
            rows.append({**rec, "action": "conflict", "reason": "NIK muncul lebih dari sekali dengan tautan berbeda"}); continue
        emps = conn.execute("SELECT * FROM employees WHERE nik=? AND nik<>'' AND employment_type=?", (nik, spec["type"])).fetchall()
        if len(emps) != 1:
            any_emp = conn.execute("SELECT employment_type FROM employees WHERE nik=? AND nik<>''", (nik,)).fetchall()
            reason = ("NIK ganda di Master Data" if len(emps) > 1 else
                      f"Terdaftar sebagai {any_emp[0]['employment_type']}, bukan {spec['type']}" if any_emp else "NIK tidak terdaftar di Master Data")
            rows.append({**rec, "action": "unmatched", "reason": reason}); continue
        emp = emps[0]
        if actor is not None and not site_allowed(actor, emp["site_name"]):
            rows.append({**rec, "action": "unmatched", "reason": "Karyawan di luar site akun Anda"}); continue
        cur = (info.get(emp["id"]) or {}).get("current")
        note = (rec.get("auto_read") or {}).get("note", "")
        join = lambda *parts: " · ".join(x for x in parts if x)
        same = _find_same_doc(conn, scope, emp["id"], key=link_key(link), number=rec["number"])
        if same:
            _, cs, ce = _doc_cols(scope)
            fill, conflict = _merge_fill(same, scope, rec["number"], "" if rec["start"].startswith("?") else rec["start"], rec["end"])
            if fill:
                action, reason = "update", join("Melengkapi dokumen yang sudah tersimpan (file/nomor sama), tidak membuat ganda", note)
            elif conflict:
                action, reason = "unchanged", f"Tanggal berbeda dengan yang tersimpan ({same[cs]} s.d. {same[ce]}) — tidak diubah; perbaiki lewat Edit bila perlu"
            else:
                action = "unchanged"
                reason = join("Sudah tersimpan, tanggal masih kosong", note) if not (same[cs] and same[ce]) else ""
            rows.append({**rec, "action": action, "employee_id": emp["id"], "employee_name": emp["employee_name"], "reason": reason,
                         "existing_id": same["id"]})
            continue
        reason = "" if not cur else "Ditambahkan sebagai dokumen baru; dokumen lama tetap di riwayat"
        rows.append({**rec, "action": "new" if not cur else "add", "employee_id": emp["id"],
                     "employee_name": emp["employee_name"], "reason": join(note, reason)})
    summary = {a: sum(1 for r in rows if r["action"] == a) for a in ("new", "add", "update", "unchanged", "unmatched", "conflict", "invalid")}
    return {"rows": rows, "summary": summary}


def apply_doc_import(conn: dbapi.Connection, scope: str, actor: dict[str, Any] | None, records: list[dict[str, Any]], filename: str) -> dict[str, Any]:
    plan = plan_doc_import(conn, scope, records)
    updated = 0; orphan_rows: list[tuple[str, str]] = []; matched: list[str] = []
    for r in plan["rows"]:
        if r["action"] in ("new", "add", "update"):
            emp = conn.execute("SELECT * FROM employees WHERE id=?", (r["employee_id"],)).fetchone()
            auto = r.get("auto_read") or {}
            kw = dict(link_url=r["link"], contract_number=r["number"], notes=f"Impor massal {DOC_IMPORT_SPEC[scope]['sheet']}", source=filename,
                      date_source=(auto.get("method") or "excel") if auto.get("ok") else "excel",
                      read_status=auto.get("status", ""), read_note=auto.get("note", "") if not auto.get("ok") else "")
            if scope == "pkwt":
                done = _add_pkwt_contract(conn, actor, emp, start_date=r["start"], end_date=r["end"], **kw)
            else:
                done = _add_pkhl_document(conn, actor, emp, valid_from=r["start"], valid_until=r["end"], **kw)
            updated += 1 if done else 0
            matched.append(r["nik"])
        elif r["action"] == "unchanged":
            matched.append(r["nik"])
        elif r["action"] == "unmatched":
            orphan_rows.append((r["nik"], r["link"]))
    record_import_orphans(conn, scope, orphan_rows, filename); clear_import_orphans(conn, scope, matched)
    s = plan["summary"]
    detail = {"filename": filename, "valid_rows": len([r for r in plan["rows"] if r["action"] != "invalid"]), "updated": updated,
              "completed": s.get("update", 0),
              "unchanged": s["unchanged"], "unmatched": s["unmatched"], "duplicate_conflicts": s["conflict"], "skipped": s["invalid"]}
    write_audit(conn, actor, IMPORT_AUDIT_ACTION[scope], detail)
    return {"ok": True, **detail, "unmatched_niks": [r["nik"] for r in plan["rows"] if r["action"] == "unmatched"][:100]}


async def _doc_import_endpoint(scope: str, file: UploadFile, dry_run: str, request: Request, read_links: str = "false",
                               as_job: str = "false") -> Any:
    from app.domains.approvals.service import _payload_response  # impor tertunda (hindari impor melingkar)
    from app.domains.jobs.service import start_job  # impor tertunda (hindari impor melingkar)
    actor = principal_of(request) or {}
    spec = DOC_IMPORT_SPEC[scope]
    raw = await file.read()
    _read_upload(raw, file.filename or "")
    filename = safe_filename(file.filename or f"{spec['sheet']}.xlsx")
    if _is_true(as_job):  # V59: proses panjang → job dengan progres X/N
        return start_job(f"{scope}_import", actor, lambda p: _doc_import_core(scope, raw, filename, dry_run, read_links, actor, p))
    return _payload_response(await run_in_threadpool(_doc_import_core, scope, raw, filename, dry_run, read_links, actor))


def _doc_import_core(scope: str, raw: bytes, filename: str, dry_run: str, read_links: str, actor: dict[str, Any], progress: Any = None) -> Any:
    from app.domains.approvals.service import _change_payload, submit_change_request  # impor tertunda (hindari impor melingkar)
    from app.domains.documents.reader import _autofill_import_records  # impor tertunda (hindari impor melingkar)
    spec = DOC_IMPORT_SPEC[scope]
    n_stage = 3 if _is_true(read_links) else 2
    if progress:
        progress.stage(1, n_stage, "Membaca file Excel")
    records, _ = _xlsx_rows(raw, spec["sheet"], {"nik": "NIK", "link": spec["link"]}, spec["optional"])
    if not records:
        raise HTTPException(status_code=400, detail=f"Tidak ditemukan baris berisi NIK dan {spec['link'].title()}.")
    if _is_true(read_links):
        if progress:
            progress.stage(2, n_stage, "Membaca masa berlaku dari dokumen", items=0, unit="dokumen")
        _autofill_import_records(scope, records, progress)
    if progress:
        progress.stage(n_stage, n_stage, "Mencocokkan dengan Master Data", items=len(records), unit="baris")
    with db() as conn:
        plan = plan_doc_import(conn, scope, records, actor)
        if progress:
            progress.set_done(len(plan["rows"]))
        if _is_true(dry_run):
            return {"ok": True, "dry_run": True, **_masked_plan(plan)}
        if not any(r["action"] in ("new", "add", "update", "unmatched") for r in plan["rows"]):
            return {"ok": True, "nothing_to_apply": True, **plan["summary"]}
        s = plan["summary"]
        req = submit_change_request(conn, actor, "bulk_import", scope, f"Impor {scope.upper()} — {filename}",
                                    f"{s['new']} baru, {s['add']} tambahan, {s['update']} dilengkapi, {s['unmatched']} tidak terdaftar, {s['conflict']} konflik",
                                    {"scope": scope, "filename": filename, "records": records})
    return _change_payload(req)
