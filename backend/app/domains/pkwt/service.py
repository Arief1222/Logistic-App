"""PKWT: kontrak berjangka, riwayat perpanjangan, PDF/tautan, pengingat, batas 5 tahun."""
from __future__ import annotations

import hashlib
import math
import uuid
from typing import Any

from fastapi import HTTPException

from app.core import dbcompat as dbapi
from app.core.config import MAX_FILE_BYTES, MAX_FILE_MB
from app.core.database import utc_now
from app.core.files import safe_filename
from app.domains.documents.common import contract_state
from app.domains.employees.profile import validate_https_link, validate_period
from app.domains.employees.records import (
    DATE_SOURCES,
    PKWT_DIR,
    _find_same_doc,
    _merge_into,
    _set_doc_meta,
    link_key,
    record_history,
)
from app.domains.projects.module_store import _valid_date_text


# ---------------------------------------------------------------------------
# PKWT — kontrak berjangka dengan riwayat perpanjangan, PDF/tautan, pengingat, batas 5 tahun, kompensasi
# ---------------------------------------------------------------------------
def _add_pkwt_contract(conn: dbapi.Connection, actor: dict[str, Any] | None, emp: Any, *, link_url: str = "", content: bytes | None = None,
                       filename: str = "", contract_number: str = "", start_date: str = "", end_date: str = "", notes: str = "",
                       source: str = "", compensation_amount: Any = None, compensation_paid_at: str = "", date_source: str = "",
                       read_status: str = "", read_note: str = "", out: dict[str, Any] | None = None) -> str | None:
    if emp["employment_type"] != "Reguler":
        raise HTTPException(status_code=400, detail="PKWT hanya untuk karyawan berposisi Reguler. Ubah posisi karyawan terlebih dahulu.")
    if len(contract_number) > 100 or len(notes) > 1000:
        raise HTTPException(status_code=400, detail="Nomor kontrak maksimal 100 karakter dan catatan maksimal 1.000 karakter.")
    start_date, end_date = validate_period(start_date, end_date)
    comp = _clean_compensation(compensation_amount)
    if compensation_paid_at and not _valid_date_text(compensation_paid_at):
        raise HTTPException(status_code=400, detail="Tanggal bayar kompensasi harus berformat YYYY-MM-DD.")
    now = utc_now(); doc_id = str(uuid.uuid4())
    stored = original = sha = ""; size = 0
    if link_url:
        link_url = validate_https_link(link_url, 2000, "Tautan PKWT")
    if link_url or content:
        # V56: file Drive yang sama / PDF identik / nomor sama → lengkapi kontrak yang ada, jangan buat ganda.
        same = _find_same_doc(conn, "pkwt", emp["id"], key=link_key(link_url) if link_url else "",
                              sha=hashlib.sha256(content).hexdigest() if (content and not link_url) else "", number=contract_number.strip())
        if same:
            merged = _merge_into(conn, "pkwt", actor, same, number=contract_number, start=start_date, end=end_date,
                                 date_source=date_source, read_status=read_status, read_note=read_note, source=source)
            if merged and comp is not None and same["compensation_amount"] is None:
                conn.execute("UPDATE pkwt_contracts SET compensation_amount=?, compensation_paid_at=? WHERE id=?", (comp, compensation_paid_at, same["id"]))
            if out is not None:
                out.update({"merged": merged, "existing_id": same["id"]})
            return same["id"] if merged else None
    if link_url:
        pass
    elif content:
        if len(content) > MAX_FILE_BYTES:
            raise HTTPException(status_code=413, detail=f"Ukuran PDF melebihi batas {MAX_FILE_MB} MB.")
        if not content.startswith(b"%PDF-"):
            raise HTTPException(status_code=415, detail="File harus berupa PDF yang valid.")
        stored = f"{doc_id}.pdf"; original = safe_filename(filename or "kontrak-pkwt.pdf")[:180]
        sha = hashlib.sha256(content).hexdigest(); size = len(content)
        (PKWT_DIR / stored).write_bytes(content)
    else:
        raise HTTPException(status_code=400, detail="Unggah PDF PKWT atau isi tautan PKWT.")
    conn.execute("""INSERT INTO pkwt_contracts(id,employee_id,contract_number,start_date,end_date,link_url,original_name,stored_name,size_bytes,
        sha256,notes,source,compensation_amount,compensation_paid_at,created_at,updated_at,created_by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                 (doc_id, emp["id"], contract_number.strip(), start_date, end_date, link_url, original, stored, size, sha, notes.strip(),
                  source, comp, compensation_paid_at, now, now, (actor or {}).get("username", "")))
    _set_doc_meta(conn, "pkwt", doc_id, link_key=link_key(link_url) if link_url else "",
                  date_source=(date_source if date_source in DATE_SOURCES else "manual") if (start_date or end_date) else "",
                  read_status=read_status, read_note=read_note[:300], read_at=utc_now() if read_status else "")
    record_history(conn, emp["id"], actor, "pkwt_added", {"pkwt": ["", contract_number or link_url[:120] or original],
                   "periode": ["", f"{start_date} s.d. {end_date}".strip()]}, source)
    return doc_id


def _clean_compensation(value: Any) -> float | None:
    if value in (None, ""):
        return None
    try:
        v = float(str(value).replace(".", "").replace(",", ".")) if isinstance(value, str) else float(value)
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail="Uang kompensasi harus berupa angka.")
    if not math.isfinite(v) or v < 0 or v > 1e12:
        raise HTTPException(status_code=400, detail="Uang kompensasi tidak valid.")
    return round(v, 2)


def _pkwt_contract_public(r: Any) -> dict[str, Any]:
    d = dict(r)
    d["kind"] = "pdf" if d["stored_name"] and not d["link_url"] else "link"
    d["purged"] = str(d.get("stored_name") or "").startswith("purged:")
    d["state"] = contract_state(d["end_date"]) if not d["is_deleted"] else ""
    d.pop("sha256", None)
    return d
