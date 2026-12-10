"""Retensi PKHL harian (bawaan 6 bulan sejak tanggal kerja)."""
from __future__ import annotations

import calendar
import logging
import os
from datetime import datetime, timedelta
from typing import Any

from app.core import dbcompat as dbapi
from app.core.config import PKHL_DIR
from app.core.database import db, utc_now
from app.domains.auth.service import ENDPOINT_ACCESS, _wib_today, _wib_tz, write_audit
from app.domains.backup.service import BACKUP_HOUR, _meta_get, _meta_set
from app.domains.jobs.service import V59_PERIODIC
from app.domains.pkhl.zip_import import PKHL_ATTACH_DIR

PKHL_RETENTION_MONTHS = max(1, int(os.getenv("PKHL_RETENTION_MONTHS", "6")))
PKHL_RETENTION_HOUR = int(os.getenv("PKHL_RETENTION_HOUR", str(BACKUP_HOUR)))   # jam WIB tugas harian


def _retention_months_back(day: str, months: int) -> str:
    y, m, d = int(day[:4]), int(day[5:7]), int(day[8:10])
    m -= months
    while m <= 0:
        m += 12
        y -= 1
    d = min(d, calendar.monthrange(y, m)[1])
    return f"{y:04d}-{m:02d}-{d:02d}"


def retention_cutoff(today: str | None = None, months: int | None = None) -> str:
    """PKHL dengan tanggal kerja SEBELUM tanggal ini sudah lewat masa simpan."""
    return _retention_months_back(today or _wib_today(), months or PKHL_RETENTION_MONTHS)


def _retention_targets(conn: dbapi.Connection, cutoff: str) -> dict[str, Any]:
    docs = conn.execute("""SELECT id, employee_id, stored_name, size_bytes, work_date FROM pkhl_documents
        WHERE work_date<>'' AND work_date<?""", (cutoff,)).fetchall()
    doc_ids = {d["id"] for d in docs}
    atts = conn.execute("""SELECT id, employee_id, pkhl_document_id, kind, stored_name, size, work_date, created_at FROM pkhl_attachments
        WHERE (work_date<>'' AND work_date<?)""", (cutoff,)).fetchall()
    atts = [a for a in atts]
    # lampiran milik PKHL yang terhapus walau tanggalnya kosong
    if doc_ids:
        extra = conn.execute(f"""SELECT id, employee_id, pkhl_document_id, kind, stored_name, size, work_date, created_at FROM pkhl_attachments
            WHERE pkhl_document_id IN ({','.join('?' * len(doc_ids))})""", list(doc_ids)).fetchall()
        seen = {a["id"] for a in atts}
        atts += [a for a in extra if a["id"] not in seen]
    # KTP terbaru per karyawan dipertahankan (dari SEMUA KTP aktif, bukan hanya yang lama)
    keep: set[str] = set()
    latest = conn.execute("""SELECT a.id, a.employee_id FROM pkhl_attachments a
        WHERE a.kind='ktp' AND a.is_deleted=0 ORDER BY a.employee_id, a.work_date DESC, a.created_at DESC""").fetchall()
    seen_emp: set[str] = set()
    for a in latest:
        if a["employee_id"] not in seen_emp:
            seen_emp.add(a["employee_id"])
            keep.add(a["id"])
    purge_atts = [a for a in atts if a["id"] not in keep]
    keep_atts = [a for a in atts if a["id"] in keep]
    return {"docs": docs, "atts": purge_atts, "keep_ktp": keep_atts,
            "bytes": sum(int(d["size_bytes"] or 0) for d in docs if not str(d["stored_name"]).startswith("link:")) +
            sum(int(a["size"] or 0) for a in purge_atts)}


def retention_status() -> dict[str, Any]:
    today = _wib_today()
    cutoff = retention_cutoff(today)
    soon = retention_cutoff((datetime.strptime(today, "%Y-%m-%d") + timedelta(days=7)).strftime("%Y-%m-%d"))
    with db() as conn:
        now_t = _retention_targets(conn, cutoff)
        soon_t = _retention_targets(conn, soon)
        last = _meta_get(conn, "last_pkhl_retention", {}) or {}
    return {"months": PKHL_RETENTION_MONTHS, "cutoff": cutoff, "due_now": {"documents": len(now_t["docs"]), "attachments": len(now_t["atts"]),
            "bytes": now_t["bytes"], "ktp_kept": len(now_t["keep_ktp"])},
            "due_7_days": {"documents": len(soon_t["docs"]), "attachments": len(soon_t["atts"]), "bytes": soon_t["bytes"]},
            "last_run": last}


def run_pkhl_retention(actor: dict[str, Any] | None = None, progress: Any = None, reason: str = "terjadwal") -> dict[str, Any]:
    cutoff = retention_cutoff()
    if progress:
        progress.stage(1, 2, f"Mencari data lebih dari {PKHL_RETENTION_MONTHS} bulan")
    with db() as conn:
        t = _retention_targets(conn, cutoff)
    files = [(PKHL_DIR, d["stored_name"]) for d in t["docs"] if d["stored_name"] and not str(d["stored_name"]).startswith(("link:", "purged:"))]
    files += [(PKHL_ATTACH_DIR, a["stored_name"]) for a in t["atts"]]
    if progress:
        progress.stage(2, 2, "Menghapus", items=len(files), unit="file")
    freed = 0
    with db() as conn:
        # Lepas KTP terbaru dari PKHL yang dihapus agar tetap tersimpan sebagai identitas.
        for a in t["keep_ktp"]:
            conn.execute("UPDATE pkhl_attachments SET pkhl_document_id='' WHERE id=?", (a["id"],))
        for a in t["atts"]:
            conn.execute("DELETE FROM pkhl_attachments WHERE id=?", (a["id"],))
        for d in t["docs"]:
            conn.execute("DELETE FROM pkhl_documents WHERE id=?", (d["id"],))
        result = {"cutoff": cutoff, "months": PKHL_RETENTION_MONTHS, "documents": len(t["docs"]), "attachments": len(t["atts"]),
                  "ktp_kept": len(t["keep_ktp"]), "bytes_freed": t["bytes"], "reason": reason}
        if t["docs"] or t["atts"]:
            write_audit(conn, actor or {"username": "sistem"}, "pkhl_retention_purged", result)
        _meta_set(conn, "last_pkhl_retention", {"at": utc_now(), **result})
    # File fisik dihapus setelah catatan tersimpan (bila gagal, file yatim dibersihkan putaran berikutnya tidak ada catatannya).
    for folder, name in files:
        try:
            p = (folder / name).resolve()
            if folder.resolve() in p.parents and p.is_file():
                freed += p.stat().st_size
                p.unlink()
        except OSError:
            logging.getLogger("shelter").warning("File retensi tidak bisa dihapus: %s", name)
        if progress:
            progress.tick()
    result["summary"] = (f"Pembersihan selesai {len(files)}/{len(files)} file — {result['documents']} PKHL, "
                         f"{result['attachments']} lampiran, {round(result['bytes_freed'] / 1024 / 1024, 1)} MB dibebaskan")
    return result


def _pkhl_retention_tick() -> None:
    now = datetime.now(_wib_tz())
    if now.hour < PKHL_RETENTION_HOUR:
        return
    with db() as conn:
        last = (_meta_get(conn, "last_pkhl_retention", {}) or {}).get("at", "")
    if last and datetime.fromisoformat(last).astimezone(_wib_tz()).strftime("%Y-%m-%d") == now.strftime("%Y-%m-%d"):
        return
    run_pkhl_retention(None, None, "terjadwal")


V59_PERIODIC.append(_pkhl_retention_tick)


ENDPOINT_ACCESS["pkhl_retention_info"] = ("pkhl", "view")
