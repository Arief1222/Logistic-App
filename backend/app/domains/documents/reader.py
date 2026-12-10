"""Baca masa berlaku PKWT/PKHL dari dokumen (PDF atau tautan Google Drive)."""
from __future__ import annotations

import os
import re
from typing import Any

from fastapi import HTTPException

from app.core import dbcompat as dbapi
from app.core.config import PKHL_DIR
from app.core.database import db, utc_now
from app.domains.auth.service import has_access, site_allowed, write_audit
from app.domains.bpjs.service import _employee_in_scope
from app.domains.documents import contract_reader
from app.domains.employees.profile import validate_period
from app.domains.employees.records import PKWT_DIR, _diff, _set_doc_meta, record_history

# ---------------------------------------------------------------------------
# V55 — Baca masa berlaku PKWT / PKHL dari dokumen (PDF atau tautan Google Drive)
# ---------------------------------------------------------------------------

CONTRACT_READER_IMPORT_MAX = int(os.getenv("CONTRACT_READER_IMPORT_MAX", "300"))
CONTRACT_READER_BATCH = int(os.getenv("CONTRACT_READER_BATCH", "100"))
CONTRACT_READER_WORKERS = int(os.getenv("CONTRACT_READER_WORKERS", "4"))
_DOC_TYPE_OF_SCOPE = {"pkwt": "PKWT", "pkhl": "PKHL"}
_EMP_TYPE_OF_SCOPE = {"pkwt": "Reguler", "pkhl": "PHL"}


def _name_key(v: Any) -> str:
    return re.sub(r"[^a-z]", "", str(v or "").casefold())


def _read_checks(scope: str, res: dict[str, Any], emp: Any | None, row_nik: str = "") -> list[str]:
    """Peringatan tambahan: jenis dokumen, NIK, dan nama dibandingkan dengan data karyawan."""
    out: list[str] = []
    want = _DOC_TYPE_OF_SCOPE[scope]
    if res.get("doc_type") and res["doc_type"] != want:
        out.append(f"Dokumen terbaca sebagai {res['doc_type']}, padahal yang diisi adalah {want}.")
    nik = row_nik or (emp["nik"] if emp is not None else "")
    if nik and res.get("nik") and res["nik"] != nik:
        out.append("NIK di dokumen berbeda dengan NIK karyawan." if not row_nik else "NIK di dokumen berbeda dengan NIK pada baris Excel.")
    if emp is not None and res.get("name") and _name_key(res["name"]) != _name_key(emp["employee_name"]):
        out.append(f"Nama di dokumen ({res['name']}) berbeda dengan nama di Master Data ({emp['employee_name']}).")
    return out


def _public_read(actor: dict[str, Any], res: dict[str, Any]) -> dict[str, Any]:
    from app.domains.exports.service import mask_value  # impor tertunda (hindari impor melingkar)
    d = {k: v for k, v in res.items() if k not in ("sha256",)}
    if d.get("nik") and not has_access(actor, "sensitive", "view"):
        d["nik"] = mask_value(d["nik"])
    return d


def _autofill_import_records(scope: str, records: list[dict[str, Any]], progress: Any = None) -> None:
    """Isi tanggal/nomor kosong pada baris impor dari isi dokumen tautannya (dipanggil sebelum pratinjau & sebelum antrean persetujuan)."""
    todo = [r for r in records if r.get("link") and str(r.get("link")).lower().startswith("https://")
            and not (str(r.get("start") or "").strip() and str(r.get("end") or "").strip())]
    skipped = todo[CONTRACT_READER_IMPORT_MAX:]
    todo = todo[:CONTRACT_READER_IMPORT_MAX]
    if progress:
        progress.set_total(len({r["link"] for r in todo}), "dokumen")
    results = contract_reader.read_many([r["link"] for r in todo], CONTRACT_READER_WORKERS,
                                        on_done=(lambda i, n: progress.set_done(i)) if progress else None)
    for r in todo:
        res = results.get(r["link"]) or {}
        if res.get("error"):
            r["_auto"] = {"ok": False, "status": "error", "note": "Tanggal tidak terbaca otomatis: " + res["error"]}
            continue
        nik = str(r.get("nik") or "").strip()
        if res.get("nik") and nik and res["nik"] != nik:
            r["_auto_error"] = "NIK di dokumen berbeda dengan NIK baris ini — periksa tautan (tanggal tidak diisi otomatis)."
            continue
        if res.get("doc_type") and res["doc_type"] != _DOC_TYPE_OF_SCOPE[scope]:
            r["_auto_error"] = f"Tautan berisi dokumen {res['doc_type']}, bukan {_DOC_TYPE_OF_SCOPE[scope]}."
            continue
        filled = []
        if not str(r.get("start") or "").strip() and res.get("start_date"):
            r["start"] = res["start_date"]; filled.append("mulai")
        if not str(r.get("end") or "").strip() and res.get("end_date"):
            r["end"] = res["end_date"]; filled.append("berakhir")
        if not str(r.get("number") or "").strip() and res.get("contract_number"):
            r["number"] = res["contract_number"][:100]; filled.append("nomor")
        if filled:
            note = f"Terbaca otomatis dari dokumen ({', '.join(filled)})"
            if res.get("start_date") and res.get("end_date"):
                note += f": {res['start_date']} s.d. {res['end_date']}"
            if res.get("text_method") == "ocr":
                note += " · hasil OCR, periksa ulang"
            dates_ok = bool(str(r.get("start") or "").strip() and str(r.get("end") or "").strip())
            if not dates_ok:
                note = "Masa berlaku tidak ditemukan di dokumen" + (" (nomor terbaca)" if "nomor" in filled else "")
            r["_auto"] = {"ok": dates_ok, "fields": filled, "note": note, "status": "ok" if dates_ok else "not_found",
                          "method": "ocr" if res.get("text_method") == "ocr" else "auto"}
        else:
            r["_auto"] = {"ok": False, "status": "not_found", "note": "Masa berlaku tidak ditemukan di dokumen"}
    for r in skipped:
        r["_auto"] = {"ok": False, "note": f"Tidak dibaca otomatis (batas {CONTRACT_READER_IMPORT_MAX} dokumen per impor)"}


def _undated_docs(conn: dbapi.Connection, scope: str, actor: dict[str, Any]) -> list[dict[str, Any]]:
    if scope == "pkwt":
        sql = """SELECT c.id, c.employee_id, c.contract_number AS number, c.start_date AS start, c.end_date AS "end", c.link_url, c.link_key, c.stored_name,
                 c.original_name, e.employee_name, e.nik, e.site_name FROM pkwt_contracts c JOIN employees e ON e.id=c.employee_id
                 WHERE c.is_deleted=0 AND (c.start_date='' OR c.end_date='' OR c.start_date IS NULL OR c.end_date IS NULL)
                 ORDER BY e.employee_name COLLATE NOCASE"""
    else:
        sql = """SELECT d.id, d.employee_id, d.contract_number AS number, d.valid_from AS start, d.valid_until AS "end", d.link_url, d.link_key, d.stored_name,
                 d.original_name, e.employee_name, e.nik, e.site_name FROM pkhl_documents d JOIN employees e ON e.id=d.employee_id
                 WHERE d.is_deleted=0 AND (d.valid_from='' OR d.valid_until='' OR d.valid_from IS NULL OR d.valid_until IS NULL)
                 ORDER BY e.employee_name COLLATE NOCASE"""
    return [dict(r) for r in conn.execute(sql).fetchall() if site_allowed(actor, r["site_name"])]


def _read_stored(scope: str, doc: dict[str, Any]) -> dict[str, Any]:
    try:
        if doc.get("link_url"):
            return contract_reader.read_document(link_url=doc["link_url"])
        name = str(doc.get("stored_name") or "")
        if not name or name.startswith(("link:", "purged:")):
            return {"error": "File PDF tidak tersedia", "code": "no_file"}
        path = (PKWT_DIR if scope == "pkwt" else PKHL_DIR) / name
        if not path.is_file():
            return {"error": "File PDF tidak ditemukan di server", "code": "no_file"}
        return contract_reader.read_document(content=path.read_bytes(), filename=doc.get("original_name") or "")
    except contract_reader.ReadError as exc:
        return {"error": str(exc), "code": exc.code}
    except Exception as exc:
        return {"error": f"Gagal membaca dokumen: {type(exc).__name__}", "code": "read_failed"}


def _autofill_preview(scope: str, actor: dict[str, Any], limit: int, progress: Any = None) -> dict[str, Any]:
    from concurrent.futures import ThreadPoolExecutor

    from app.domains.documents.dedupe import _duplicate_index  # impor tertunda (hindari impor melingkar)
    with db() as conn:
        docs = _undated_docs(conn, scope, actor)
        dup_of = _duplicate_index(conn, scope)
    dups = [d for d in docs if d["id"] in dup_of]
    docs = [d for d in docs if d["id"] not in dup_of]
    total = len(docs); docs = docs[:max(1, min(limit, CONTRACT_READER_BATCH))]
    if progress:
        progress.stage(1, 2, "Membaca dokumen", items=len(docs), unit="dokumen")
    results = []
    with ThreadPoolExecutor(max_workers=max(1, min(CONTRACT_READER_WORKERS, 8))) as ex:
        for res in ex.map(lambda d: _read_stored(scope, d), docs):
            results.append(res)
            if progress:
                progress.tick()
    if progress:
        progress.stage(2, 2, "Menyusun usulan")
    items = []
    failed: list[tuple[str, str, str]] = []
    for d, res in zip(docs, results):
        item = {"id": d["id"], "employee_id": d["employee_id"], "employee_name": d["employee_name"], "site_name": d["site_name"],
                "current": {"number": d["number"] or "", "start": d["start"] or "", "end": d["end"] or ""},
                "source": "tautan" if d["link_url"] else "PDF"}
        if res.get("error"):
            failed.append((d["id"], "error", res["error"]))
            item.update({"status": "error", "message": res["error"]})
        else:
            warn = list(res.get("warnings") or [])
            if res.get("nik") and d["nik"] and res["nik"] != d["nik"]:
                item.update({"status": "mismatch", "message": "NIK di dokumen berbeda dengan NIK karyawan — tidak diisi otomatis."})
                items.append(item); continue
            if res.get("doc_type") and res["doc_type"] != _DOC_TYPE_OF_SCOPE[scope]:
                warn.append(f"Dokumen terbaca sebagai {res['doc_type']}.")
            if res.get("name") and _name_key(res["name"]) != _name_key(d["employee_name"]):
                warn.append(f"Nama di dokumen: {res['name']}.")
            proposed = {"number": d["number"] or res.get("contract_number", "")[:100], "start": d["start"] or res.get("start_date", ""),
                        "end": d["end"] or res.get("end_date", "")}
            ok = bool(proposed["start"] and proposed["end"])
            item.update({"status": "ok" if ok else "not_found", "proposed": proposed, "evidence": res.get("evidence", ""),
                         "method": res.get("text_method", ""), "warnings": warn,
                         "message": "" if ok else "Masa berlaku tidak ditemukan di dokumen."})
            if not ok:
                failed.append((d["id"], "not_found", "Masa berlaku tidak ditemukan di dokumen"))
        items.append(item)
    if failed:  # simpan status gagal baca agar terlihat di tabel (tanggal tidak diubah)
        with db() as conn:
            for doc_id, st, note in failed:
                _set_doc_meta(conn, scope, doc_id, read_status=st, read_note=note[:300], read_at=utc_now())
    return {"items": items, "total_undated": total, "checked": len(items), "ready": sum(1 for i in items if i["status"] == "ok"),
            "duplicates": len(dups)}


def _autofill_apply(scope: str, actor: dict[str, Any], items: list[dict[str, Any]]) -> dict[str, Any]:
    if not isinstance(items, list) or not items:
        raise HTTPException(status_code=400, detail="Tidak ada dokumen yang dipilih.")
    if len(items) > 1000:
        raise HTTPException(status_code=400, detail="Maksimal 1.000 dokumen sekali simpan.")
    table, c_start, c_end = (("pkwt_contracts", "start_date", "end_date") if scope == "pkwt" else ("pkhl_documents", "valid_from", "valid_until"))
    updated = 0; skipped: list[str] = []
    with db() as conn:
        for it in items:
            doc_id = str((it or {}).get("id") or "")
            row = conn.execute(f"SELECT * FROM {table} WHERE id=? AND is_deleted=0", (doc_id,)).fetchone()
            if not row:
                skipped.append(doc_id); continue
            emp = _employee_in_scope(conn, actor, row["employee_id"])
            start, end = validate_period(row[c_start] or it.get("start") or "", row[c_end] or it.get("end") or "")
            number = row["contract_number"] or str(it.get("number") or "").strip()[:100]
            new = {"contract_number": number, c_start: start, c_end: end}
            changes = _diff(row, new, new.keys())
            if not changes:
                continue
            conn.execute(f"UPDATE {table} SET contract_number=?, {c_start}=?, {c_end}=?, updated_at=? WHERE id=?", (number, start, end, utc_now(), doc_id))
            _set_doc_meta(conn, scope, doc_id, date_source="ocr" if it.get("method") == "ocr" else "auto", read_status="ok", read_note="", read_at=utc_now())
            record_history(conn, emp["id"], actor, f"{scope}_dates_from_document", changes, "Baca dari dokumen")
            updated += 1
        write_audit(conn, actor, f"{scope}_dates_autofilled", {"updated": updated, "skipped": len(skipped)})
    return {"ok": True, "updated": updated, "skipped": len(skipped)}
