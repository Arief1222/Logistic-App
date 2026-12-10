"""Validasi & penyamaran data karyawan (NIK, rekening, KPJ) serta folder site."""
from __future__ import annotations

import re
from typing import Any

from fastapi import HTTPException

from app.core import dbcompat as dbapi
from app.domains.auth.service import _wib_today, actor_sites, deny
from app.domains.employees.records import BPJS_KPJ_DIGITS
from app.domains.projects.module_store import _valid_date_text

EMPLOYEE_PROFILE_FIELDS = ("nik", "phone_number", "address", "date_of_birth", "bank_name", "bank_account_number",
                           "bank_account_holder", "bpjs_number", "site_name", "join_date")
# V54: data penting yang selalu disamarkan oleh server. Nilai lengkap hanya lewat reveal (izin "Data penting", tercatat di log).
SENSITIVE_EMPLOYEE_FIELDS = ("nik", "phone_number", "bank_account_number", "bpjs_number", "address", "date_of_birth")
BANK_FIELDS = ("bank_name", "bank_account_number", "bank_account_holder")
MASK_CHAR = "•"


def mask_field(field: str, value: Any) -> str:
    from app.domains.exports.service import mask_value  # impor tertunda (hindari impor melingkar)
    text = str(value or "")
    if not text:
        return ""
    if field == "address":
        return MASK_CHAR * 6
    if field == "date_of_birth":
        return MASK_CHAR * 4 + "-" + MASK_CHAR * 2 + "-" + MASK_CHAR * 2
    return mask_value(text)


def mask_employee(d: dict[str, Any]) -> dict[str, Any]:
    for f in SENSITIVE_EMPLOYEE_FIELDS:
        if f in d:
            d[f] = mask_field(f, d.get(f))
    return d


def validate_kpj(value: Any, required: bool = False) -> str:
    """Nomor KPJ BPJS Ketenagakerjaan: hanya angka, panjang BPJS_KPJ_DIGITS (bawaan 11; 0 = tidak dicek)."""
    v = re.sub(r"[\s.\-/]", "", str(value or ""))
    if not v:
        if required:
            raise HTTPException(status_code=400, detail="Nomor KPJ wajib diisi.")
        return ""
    if not v.isdigit() or (BPJS_KPJ_DIGITS and len(v) != BPJS_KPJ_DIGITS) or len(v) > 30:
        raise HTTPException(status_code=400, detail=f"Nomor KPJ harus {BPJS_KPJ_DIGITS} digit angka." if BPJS_KPJ_DIGITS else "Nomor KPJ harus berupa angka.")
    return v


def kpj_problem(value: str) -> str:
    try:
        validate_kpj(value, required=True)
        return ""
    except HTTPException as exc:
        return str(exc.detail)


def validate_https_link(value: Any, limit: int = 1000, label: str = "Tautan") -> str:
    v = str(value or "").strip()
    if not re.match(r"^https://", v, re.I) or len(v) > limit or re.search(r"\s", v):
        raise HTTPException(status_code=400, detail=f"{label} harus diawali https://, tanpa spasi, maksimal {limit} karakter.")
    return v


def validate_period(start: Any, end: Any) -> tuple[str, str]:
    s, e = str(start or "").strip(), str(end or "").strip()
    for value, label in ((s, "Tanggal mulai"), (e, "Tanggal berakhir")):
        if value and not _valid_date_text(value):
            raise HTTPException(status_code=400, detail=f"{label} harus berformat YYYY-MM-DD.")
    if s and e and e < s:
        raise HTTPException(status_code=400, detail="Tanggal berakhir tidak boleh sebelum tanggal mulai.")
    return s, e


def clean_employee_profile(payload: dict[str, Any], existing: dbapi.Row | None = None) -> dict[str, str]:
    values: dict[str, str] = {}
    limits = {"nik": 16, "phone_number": 30, "address": 500, "date_of_birth": 10, "bank_name": 100, "bank_account_number": 40,
              "bank_account_holder": 120, "bpjs_number": 30, "site_name": 120, "join_date": 10}
    for field in EMPLOYEE_PROFILE_FIELDS:
        raw = payload.get(field, existing[field] if existing is not None else "")
        value = str(raw or "").strip()
        if len(value) > limits[field]:
            raise HTTPException(status_code=400, detail=f"{field} maksimal {limits[field]} karakter.")
        values[field] = value
    # Validasi hanya field yang benar-benar dikirim (nilai lama hasil impor modul tidak menghalangi edit lain).
    sent = lambda f: existing is None or f in payload
    if sent("nik") and values["nik"] and not re.fullmatch(r"\d{16}", values["nik"]):
        raise HTTPException(status_code=400, detail="NIK harus terdiri dari tepat 16 angka.")
    for f, label in (("date_of_birth", "Tanggal lahir"), ("join_date", "Tanggal mulai bekerja")):
        if sent(f) and values[f] and not _valid_date_text(values[f]):
            raise HTTPException(status_code=400, detail=f"{label} harus berformat YYYY-MM-DD.")
    if sent("date_of_birth") and values["date_of_birth"] and values["date_of_birth"] > _wib_today():
        raise HTTPException(status_code=400, detail="Tanggal lahir tidak boleh di masa depan.")
    if sent("phone_number") and values["phone_number"] and not re.fullmatch(r"\+?[0-9][0-9 \-]{6,20}", values["phone_number"]):
        raise HTTPException(status_code=400, detail="Nomor HP hanya boleh berisi angka (boleh diawali +), 7–21 karakter.")
    if sent("bank_account_number") and values["bank_account_number"] and not re.fullmatch(r"[0-9][0-9 \-.]{3,39}", values["bank_account_number"]):
        raise HTTPException(status_code=400, detail="Nomor rekening hanya boleh berisi angka.")
    if sent("bpjs_number") and values["bpjs_number"] and (existing is None or values["bpjs_number"] != (existing["bpjs_number"] or "")):
        values["bpjs_number"] = validate_kpj(values["bpjs_number"])
    return values


def _require_unscoped(actor: dict[str, Any], request: Any) -> None:
    if actor_sites(actor) is not None:
        raise deny(actor, request, "Akun yang dibatasi per site tidak dapat membuat, mengganti nama, atau menghapus folder site.")
