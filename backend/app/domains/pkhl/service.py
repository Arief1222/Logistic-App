"""PKHL (Perjanjian Kerja Harian Lepas): daftar, pengingat, tautan dokumen."""
from __future__ import annotations

import hashlib
import uuid
from datetime import timedelta
from typing import Any

from fastapi import HTTPException

from app.core import dbcompat as dbapi
from app.core.config import MAX_FILE_BYTES, MAX_FILE_MB, PKHL_DIR
from app.core.database import db, utc_now
from app.core.files import safe_filename
from app.domains.auth.service import _now, write_audit
from app.domains.employees.profile import validate_https_link, validate_period
from app.domains.employees.records import (
    DATE_SOURCES,
    PKHL_PURGE_DAYS,
    PKWT_DIR,
    _find_same_doc,
    _merge_into,
    _set_doc_meta,
    link_key,
    record_history,
)


# ---------------------------------------------------------------------------
# PKHL — satu aturan untuk semua jalur (form Master Data, halaman PKHL, impor, pengecekan)
# ---------------------------------------------------------------------------
def _add_pkhl_document(conn: dbapi.Connection, actor: dict[str, Any] | None, emp: Any, *, link_url: str = "", content: bytes | None = None,
                       filename: str = "", contract_number: str = "", valid_from: str = "", valid_until: str = "", notes: str = "",
                       source: str = "", skip_same_link: bool = False, date_source: str = "", read_status: str = "", read_note: str = "",
                       out: dict[str, Any] | None = None) -> str | None:
    """Tambah dokumen PKHL (PDF atau tautan https). Hanya karyawan PHL. Dokumen lama tetap tersimpan sebagai riwayat.
    V56: tautan ke file Drive yang sama / PDF identik / nomor sama → dokumen lama DILENGKAPI, bukan digandakan."""
    if emp["employment_type"] != "PHL":
        raise HTTPException(status_code=400, detail="PKHL hanya untuk karyawan berposisi PHL. Ubah posisi karyawan terlebih dahulu.")
    if len(contract_number) > 100 or len(notes) > 1000:
        raise HTTPException(status_code=400, detail="Nomor perjanjian maksimal 100 karakter dan catatan maksimal 1.000 karakter.")
    valid_from, valid_until = validate_period(valid_from, valid_until)
    now = utc_now(); doc_id = str(uuid.uuid4())
    if link_url:
        link_url = validate_https_link(link_url, 1000, "Tautan PKHL")
    key = link_key(link_url) if link_url else ""
    sha = hashlib.sha256(content).hexdigest() if (content and not link_url) else ""
    same = _find_same_doc(conn, "pkhl", emp["id"], key=key, sha=sha, number=contract_number.strip())
    if same:
        merged = _merge_into(conn, "pkhl", actor, same, number=contract_number, start=valid_from, end=valid_until,
                             date_source=date_source, read_status=read_status, read_note=read_note, source=source)
        if out is not None:
            out.update({"merged": merged, "existing_id": same["id"]})
        return same["id"] if merged else None
    meta = {"link_key": key, "date_source": (date_source if date_source in DATE_SOURCES else "manual") if (valid_from or valid_until) else "",
            "read_status": read_status, "read_note": read_note[:300], "read_at": utc_now() if read_status else ""}
    if link_url:
        conn.execute("""INSERT INTO pkhl_documents(id,employee_id,contract_number,original_name,stored_name,size_bytes,sha256,
            valid_from,valid_until,notes,is_deleted,created_at,updated_at,link_url,source) VALUES(?,?,?,?,?,?,?,?,?,?,0,?,?,?,?)""",
                     (doc_id, emp["id"], contract_number.strip(), "Tautan PKHL", f"link:{doc_id}", 0, "", valid_from, valid_until,
                      notes.strip(), now, now, link_url, source))
        _set_doc_meta(conn, "pkhl", doc_id, **meta)
        record_history(conn, emp["id"], actor, "pkhl_added", {"pkhl": ["", link_url[:200]], "valid_until": ["", valid_until]}, source)
        return doc_id
    if not content:
        raise HTTPException(status_code=400, detail="Unggah file PDF atau isi tautan PKHL.")
    if len(content) > MAX_FILE_BYTES:
        raise HTTPException(status_code=413, detail=f"Ukuran PDF melebihi batas {MAX_FILE_MB} MB.")
    if not content.startswith(b"%PDF-"):
        raise HTTPException(status_code=415, detail="File harus berupa PDF yang valid.")
    stored_name = f"{doc_id}.pdf"
    original_name = safe_filename(filename or "perjanjian-pkhl.pdf")[:180]
    (PKHL_DIR / stored_name).write_bytes(content)
    conn.execute("""INSERT INTO pkhl_documents(id,employee_id,contract_number,original_name,stored_name,size_bytes,sha256,
        valid_from,valid_until,notes,is_deleted,created_at,updated_at,source) VALUES(?,?,?,?,?,?,?,?,?,?,0,?,?,?)""",
                 (doc_id, emp["id"], contract_number.strip(), original_name, stored_name, len(content), hashlib.sha256(content).hexdigest(),
                  valid_from, valid_until, notes.strip(), now, now, source))
    _set_doc_meta(conn, "pkhl", doc_id, **meta)
    record_history(conn, emp["id"], actor, "pkhl_added", {"pkhl": ["", original_name], "valid_until": ["", valid_until]}, source)
    return doc_id


def purge_deleted_pkhl_files() -> int:
    """Hapus file PDF PKHL yang sudah dihapus lebih dari PKHL_PURGE_DAYS hari (baris riwayat tetap ada, tidak bisa dipulihkan)."""
    if not PKHL_PURGE_DAYS:
        return 0
    cutoff = (_now() - timedelta(days=PKHL_PURGE_DAYS)).isoformat()
    n = 0
    with db() as conn:
        for table, folder in (("pkhl_documents", PKHL_DIR), ("pkwt_contracts", PKWT_DIR)):
            col_deleted = "COALESCE(NULLIF(deleted_at,''), updated_at)"
            purged_filter = "purged_at=''" if table == "pkhl_documents" else "stored_name NOT LIKE 'purged:%'"
            for r in conn.execute(f"SELECT id, stored_name FROM {table} WHERE is_deleted=1 AND {col_deleted}<? AND {purged_filter}", (cutoff,)).fetchall():
                if r["stored_name"] and not r["stored_name"].startswith("link:"):
                    (folder / r["stored_name"]).unlink(missing_ok=True)
                if table == "pkhl_documents":
                    conn.execute("UPDATE pkhl_documents SET purged_at=? WHERE id=?", (utc_now(), r["id"]))
                else:
                    conn.execute("UPDATE pkwt_contracts SET stored_name=? WHERE id=?", ("purged:" + (r["stored_name"] or ""), r["id"]))
                n += 1
        if n:
            write_audit(conn, {"username": "sistem"}, "deleted_files_purged", {"count": n, "older_than_days": PKHL_PURGE_DAYS})
    return n
