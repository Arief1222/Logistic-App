"""Endpoint HTTP domain contracts. Logika ada di modul service domain ini."""
from __future__ import annotations

import re
import urllib.error
import urllib.parse
import urllib.request
from datetime import date as date_cls
from datetime import timedelta
from typing import Any

from fastapi import APIRouter, Depends, File, HTTPException, Request, UploadFile
from fastapi.responses import Response

from app.core.config import MAX_FILE_BYTES
from app.core.database import db, utc_now
from app.core.files import safe_filename
from app.domains.auth.service import ENDPOINT_ACCESS, auth, principal_of, require_access, write_audit
from app.domains.backup.service import _meta_set
from app.domains.bpjs.service import _employee_in_scope
from app.domains.contracts import templates as contract_templates
from app.domains.contracts.service import (
    CONTRACT_SETTINGS_DEFAULT,
    TEMPLATE_DIR,
    _contract_settings,
    _kind_or_404,
    _template_bytes,
)
from app.domains.employees.profile import validate_period
from app.domains.employees.records import _doc_cols, record_history

router = APIRouter()

@router.get("/api/v1/contracts/templates/{kind}", dependencies=[Depends(auth)])
def contract_template_info(kind: str, request: Request = None):
    kind = _kind_or_404(kind)
    require_access(principal_of(request) or {}, kind, "view")
    content, custom = _template_bytes(kind)
    with db() as conn:
        st = _contract_settings(conn)
    return {"custom": custom, "placeholders": contract_templates.placeholders_in(content), "known": contract_templates.PLACEHOLDERS,
            "numbering": st[kind], "company": st["company"], "sites": st["sites"]}


@router.get("/api/v1/contracts/templates/{kind}/file", dependencies=[Depends(auth)])
def contract_template_file(kind: str, request: Request = None):
    kind = _kind_or_404(kind)
    require_access(principal_of(request) or {}, kind, "view")
    content, custom = _template_bytes(kind)
    return Response(content, media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                    headers={"Content-Disposition": f'attachment; filename="Templat-{kind.upper()}{"" if custom else "-bawaan"}.docx"'})


@router.put("/api/v1/contracts/templates/{kind}", dependencies=[Depends(auth)])
async def upload_contract_template(kind: str, file: UploadFile = File(...), request: Request = None):
    kind = _kind_or_404(kind)
    actor = principal_of(request) or {}
    require_access(actor, kind, "edit")
    content = await file.read(MAX_FILE_BYTES + 1)
    if len(content) > MAX_FILE_BYTES or not content.startswith(b"PK"):
        raise HTTPException(status_code=415, detail="Templat harus file Word .docx.")
    try:
        found = contract_templates.placeholders_in(content)
    except Exception:
        raise HTTPException(status_code=415, detail="File Word tidak bisa dibaca. Simpan ulang sebagai .docx.")
    if not found:
        raise HTTPException(status_code=400, detail="Templat tidak berisi penanda seperti {{NAMA}} atau {{TANGGAL_MULAI}}.")
    (TEMPLATE_DIR / f"{kind}.docx").write_bytes(content)
    with db() as conn:
        write_audit(conn, actor, "contract_template_uploaded", {"kind": kind, "file": safe_filename(file.filename or ""), "placeholders": found})
    unknown = [p for p in found if p not in contract_templates.PLACEHOLDERS]
    return {"ok": True, "placeholders": found, "unknown": unknown}


@router.delete("/api/v1/contracts/templates/{kind}", dependencies=[Depends(auth)])
def reset_contract_template(kind: str, request: Request = None):
    kind = _kind_or_404(kind)
    actor = principal_of(request) or {}
    require_access(actor, kind, "edit")
    (TEMPLATE_DIR / f"{kind}.docx").unlink(missing_ok=True)
    with db() as conn:
        write_audit(conn, actor, "contract_template_reset", {"kind": kind})
    return {"ok": True}


@router.put("/api/v1/contracts/settings", dependencies=[Depends(auth)])
def update_contract_settings(payload: dict[str, Any], request: Request = None):
    """Pola nomor & nomor urut berikutnya, data perusahaan, dan bawaan per site (klien, posisi, upah, kode)."""
    actor = principal_of(request) or {}
    require_access(actor, ("pkwt", "pkhl"), "edit")
    with db() as conn:
        st = _contract_settings(conn)
        for kind in ("pkwt", "pkhl"):
            v = payload.get(kind)
            if isinstance(v, dict):
                if "pattern" in v:
                    pat = str(v["pattern"] or "").strip()[:120]
                    if "{SEQ" not in pat:
                        raise HTTPException(status_code=400, detail="Pola nomor wajib berisi {SEQ} atau {SEQ4}.")
                    st[kind]["pattern"] = pat
                if "next_seq" in v:
                    try:
                        n = int(v["next_seq"])
                    except (TypeError, ValueError):
                        raise HTTPException(status_code=400, detail="Nomor urut harus angka.")
                    if not 1 <= n <= 10**7:
                        raise HTTPException(status_code=400, detail="Nomor urut tidak wajar.")
                    st[kind]["next_seq"] = n
        if isinstance(payload.get("company"), dict):
            st["company"].update({k: str(payload["company"].get(k) or "")[:300] for k in CONTRACT_SETTINGS_DEFAULT["company"] if k in payload["company"]})
        if isinstance(payload.get("sites"), dict):
            clean = {}
            for site, v in list(payload["sites"].items())[:200]:
                if isinstance(v, dict):
                    clean[str(site)[:120]] = {k: str(v.get(k) or "")[:200] for k in ("klien", "posisi", "upah", "satuan", "kode")}
            st["sites"] = clean
        _meta_set(conn, "contract_settings", st)
        write_audit(conn, actor, "contract_settings_updated", {"keys": sorted(payload)})
    return {"ok": True, **{k: st[k] for k in ("pkwt", "pkhl", "company", "sites")}}


@router.post("/api/v1/contracts/generate", dependencies=[Depends(auth)])
def generate_contract(payload: dict[str, Any], request: Request = None):
    """Isi templat PKWT/PKHL dengan data karyawan. Nomor kosong → nomor otomatis berikutnya (dicadangkan & dicatat)."""
    actor = principal_of(request) or {}
    kind = _kind_or_404(str(payload.get("kind") or ""))
    require_access(actor, kind, "edit")
    start, end = validate_period(payload.get("start_date") or "", payload.get("end_date") or "")
    if not (start and end):
        raise HTTPException(status_code=400, detail="Isi tanggal mulai dan berakhir.")
    f = {k: str(v or "").strip()[:300] for k, v in (payload.get("fields") or {}).items() if k in contract_templates.PLACEHOLDERS}
    with db() as conn:
        emp = _employee_in_scope(conn, actor, str(payload.get("employee_id") or ""))
        st = _contract_settings(conn)
        site_def = st["sites"].get(emp["site_name"] or "", {})
        number = str(payload.get("number") or "").strip()[:100]
        reserved = False
        if not number:
            seq = int(st[kind]["next_seq"])
            today = date_cls.fromisoformat(start)
            for _ in range(1000):
                number = contract_templates.format_number(st[kind]["pattern"], seq, kind, today, site_def.get("kode") or f.get("SITE", ""))
                if not conn.execute("SELECT 1 FROM contract_numbers WHERE number=?", (number,)).fetchone():
                    break
                seq += 1
            st[kind]["next_seq"] = seq + 1
            _meta_set(conn, "contract_settings", st)
            reserved = True
        if conn.execute("SELECT 1 FROM contract_numbers WHERE number=? AND employee_id<>?", (number, emp["id"])).fetchone():
            raise HTTPException(status_code=409, detail=f"Nomor {number} sudah dipakai karyawan lain.")
        conn.execute("""INSERT INTO contract_numbers(number,kind,employee_id,employee_name,start_date,end_date,created_by,created_at) VALUES(?,?,?,?,?,?,?,?)
            ON CONFLICT(number) DO UPDATE SET start_date=excluded.start_date, end_date=excluded.end_date""",
                     (number, kind, emp["id"], emp["employee_name"], start, end, actor.get("username", ""), utc_now()))
        comp = st["company"]
        upah = f.get("UPAH") or site_def.get("upah") or ""
        upah_num = int(re.sub(r"\D", "", upah) or 0)
        values = {
            "NOMOR": number, "NAMA": emp["employee_name"].upper(), "NIK": emp["nik"] or "", "ALAMAT": emp["address"] or "",
            "TANGGAL_LAHIR": contract_templates.tgl(emp["date_of_birth"]) if emp["date_of_birth"] else "", "SITE": emp["site_name"] or "",
            "KLIEN": site_def.get("klien", ""), "POSISI": site_def.get("posisi", ""), "SATUAN_UPAH": site_def.get("satuan") or ("per hari" if kind == "pkhl" else "per hari"),
            "UPAH": f"{upah_num:,}".replace(",", ".") if upah_num else "", "UPAH_TERBILANG": contract_templates.terbilang(upah_num) if upah_num else "",
            "TANGGAL_MULAI": contract_templates.tgl(start), "TANGGAL_BERAKHIR": contract_templates.tgl(end),
            "JANGKA_WAKTU": contract_templates.months_between(start, end), "TANGGAL_TTD": contract_templates.tgl(start),
            "KOTA": comp.get("kota", ""), "PERUSAHAAN": comp.get("perusahaan", ""), "ALAMAT_PERUSAHAAN": comp.get("alamat_perusahaan", ""),
            "PIHAK_PERTAMA": comp.get("pihak_pertama", ""), "JABATAN_PIHAK_PERTAMA": comp.get("jabatan_pihak_pertama", ""),
            "TEMPAT_LAHIR": "", "JENIS_KELAMIN": "",
        }
        values.update({k: v for k, v in f.items() if v})
        if "UPAH" in f and f["UPAH"]:
            values["UPAH"] = f"{upah_num:,}".replace(",", ".")
        content, _ = _template_bytes(kind)
        out = contract_templates.fill(content, values)
        write_audit(conn, actor, "contract_generated", {"kind": kind, "employee": emp["employee_name"], "number": number, "start": start,
                    "end": end, "auto_number": reserved}, "employee", emp["id"])
        record_history(conn, emp["id"], actor, f"{kind}_document_generated", {"nomor": ["", number], "periode": ["", f"{start} s.d. {end}"]})
    name = safe_filename(f"{kind.upper()} {emp['employee_name']} {start}.docx")
    return Response(out, media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                    headers={"Content-Disposition": f'attachment; filename="{name}"', "X-Contract-Number": urllib.parse.quote(number)})


@router.post("/api/v1/contracts/{kind}/{doc_id}/decision", dependencies=[Depends(auth)])
def contract_renewal_decision(kind: str, doc_id: str, payload: dict[str, Any], request: Request = None):
    """Catat keputusan perpanjangan: 'perpanjang', 'tidak', atau '' (batalkan)."""
    kind = _kind_or_404(kind)
    actor = principal_of(request) or {}
    require_access(actor, kind, "edit")
    decision = str(payload.get("decision") or "")
    if decision not in ("perpanjang", "tidak", ""):
        raise HTTPException(status_code=400, detail="Keputusan harus 'perpanjang' atau 'tidak'.")
    note = str(payload.get("note") or "").strip()[:500]
    if decision == "tidak" and not note:
        raise HTTPException(status_code=400, detail="Tulis alasan tidak diperpanjang.")
    table, cs, ce = _doc_cols(kind)
    with db() as conn:
        row = conn.execute(f"SELECT * FROM {table} WHERE id=? AND is_deleted=0", (doc_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Dokumen tidak ditemukan.")
        emp = _employee_in_scope(conn, actor, row["employee_id"])
        conn.execute(f"UPDATE {table} SET renewal_decision=?, renewal_note=?, renewal_at=?, renewal_by=?, updated_at=? WHERE id=?",
                     (decision, note, utc_now() if decision else "", actor.get("username", "") if decision else "", utc_now(), doc_id))
        record_history(conn, emp["id"], actor, f"{kind}_renewal_decision", {"keputusan": [row["renewal_decision"], decision], "catatan": ["", note]})
        write_audit(conn, actor, "contract_renewal_decision", {"kind": kind, "employee": emp["employee_name"], "decision": decision}, "employee", emp["id"])
    nxt = None
    if decision == "perpanjang" and row[ce]:
        try:
            a, b = date_cls.fromisoformat(row[cs] or row[ce]), date_cls.fromisoformat(row[ce])
            ns = b + timedelta(days=1)
            ne = ns + (b - a)
            nxt = {"start_date": ns.isoformat(), "end_date": ne.isoformat()}
        except ValueError:
            pass
    return {"ok": True, "next": nxt}


ENDPOINT_ACCESS.update({
    "contract_template_info": (("pkwt", "pkhl"), "view"), "contract_template_file": (("pkwt", "pkhl"), "view"),
    "upload_contract_template": (("pkwt", "pkhl"), "edit"), "reset_contract_template": (("pkwt", "pkhl"), "edit"),
    "update_contract_settings": (("pkwt", "pkhl"), "edit"), "generate_contract": (("pkwt", "pkhl"), "edit"),
    "contract_renewal_decision": (("pkwt", "pkhl"), "edit"),
})
