"""V59 — Pembaca file absensi harian Gateway Madiun/Malang (murni, tanpa database).

Format yang dikenali:
1. "Laporan Kehadiran" mesin absen (reguler): kolom No, Username, ID Pegawai, Nama, Departemen, Jabatan,
   Total H/C/I/?, lalu per tanggal: status, In, Out. Satu file bisa berisi beberapa tanggal.
2. "TANGGAL … SHIFT A/B" (PHL): judul "… SHIFT A 07.00-19.00", "PERIODE 01 DESEMBER 2026", kolom NO, NIK KTP,
   NAMA, NOMOR HP, JABATAN, JENIS ABSEN, NAMA REGULER, lalu in/out berisi tanda "M".

Hasil: baris {date, nik, nama, hp, jabatan, tipe 'R'|'P', jam_in, jam_out, shift 'A'|'B'|'', status, row}.
Jam masuk PHL = jam mulai shift dari judul (file tidak memuat jam); Jam Out hanya dari mesin absen.
"""
from __future__ import annotations

import re
from datetime import date, datetime
from io import BytesIO
from typing import Any

MONTHS_ID = {m: i for i, m in enumerate(["januari", "februari", "maret", "april", "mei", "juni", "juli", "agustus",
                                          "september", "oktober", "november", "desember"], start=1)}
MAX_ROWS = 5000


class DailyFileError(ValueError):
    pass


def _s(v: Any) -> str:
    return re.sub(r"\s+", " ", str(v if v is not None else "")).strip()


def _nik(v: Any) -> str:
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    return re.sub(r"\D", "", str(v or ""))


def _hp(v: Any) -> str:
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    d = re.sub(r"\D", "", str(v or ""))
    if d and not d.startswith("0") and not d.startswith("62") and len(d) >= 9:
        d = "0" + d  # angka HP yang tersimpan sebagai bilangan kehilangan 0 di depan
    return d


def _clock(v: Any) -> str:
    if isinstance(v, datetime):
        return v.strftime("%H:%M")
    m = re.fullmatch(r"\s*(\d{1,2})[:.](\d{2})(?::\d{2})?\s*", str(v or ""))
    if not m or int(m.group(1)) > 23 or int(m.group(2)) > 59:
        return ""
    return f"{int(m.group(1)):02d}:{m.group(2)}"


def _id_date(text: str) -> date | None:
    m = re.search(r"(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})", text)
    if not m or m.group(2).lower() not in MONTHS_ID:
        return None
    try:
        return date(int(m.group(3)), MONTHS_ID[m.group(2).lower()], int(m.group(1)))
    except ValueError:
        return None


def _load(raw: bytes):
    from openpyxl import load_workbook
    if not raw.startswith(b"PK\x03\x04"):
        raise DailyFileError("File bukan Excel .xlsx yang valid.")
    try:
        return load_workbook(BytesIO(raw), data_only=True, read_only=False)
    except Exception as exc:  # noqa: BLE001
        raise DailyFileError(f"File Excel tidak bisa dibaca: {type(exc).__name__}.") from exc


def detect(ws) -> str:
    head = " ".join(_s(ws.cell(r, c).value).lower() for r in range(1, 6) for c in range(1, 10))
    if "username" in head and "id pegawai" in head:
        return "mesin"
    if "nik ktp" in head and "periode" in head and "shift" in head:
        return "phl_shift"
    return ""


def parse(raw: bytes, filename: str = "") -> dict[str, Any]:
    wb = _load(raw)
    ws = wb.worksheets[0]
    kind = detect(ws)
    if kind == "mesin":
        rows, info = _parse_machine(ws, filename)
    elif kind == "phl_shift":
        rows, info = _parse_phl(ws, filename)
    else:
        raise DailyFileError("Format tidak dikenali. Gunakan file Laporan Kehadiran mesin absen atau file TANGGAL … SHIFT A/B (PHL).")
    return {"kind": kind, "filename": filename, "rows": rows, **info}


def _parse_machine(ws, filename: str) -> tuple[list[dict], dict]:
    # Baris 1: judul kolom + nama bulan; baris 2: nomor tanggal di kolom status; baris 3: In/Out.
    month_name, month_col = "", 0
    for c in range(1, ws.max_column + 1):
        v = _s(ws.cell(1, c).value).lower()
        if v in MONTHS_ID:
            month_name, month_col = v, c
            break
    if not month_name:
        raise DailyFileError("Laporan Kehadiran: nama bulan pada baris judul tidak ditemukan.")
    m = re.search(r"(\d{2})-([A-Za-z]+)-(\d{4})", filename or "")
    year = int(m.group(3)) if m else None
    if year is None:
        m2 = re.search(r"_(\d{4})(\d{2})(\d{2})", filename or "")
        year = int(m2.group(1)) if m2 else datetime.now().year
    days: list[tuple[int, int]] = []  # (kolom status, tanggal)
    c = month_col
    while c <= ws.max_column:
        d = ws.cell(2, c).value
        if isinstance(d, (int, float)) and 1 <= int(d) <= 31:
            days.append((c, int(d)))
            c += 3
        else:
            c += 1
    if not days:
        raise DailyFileError("Laporan Kehadiran: kolom tanggal tidak ditemukan.")
    head = {(_s(ws.cell(1, c).value).lower()): c for c in range(1, month_col)}
    col_user, col_id, col_nama = head.get("username"), head.get("id pegawai"), head.get("nama")
    col_dept, col_jab = head.get("departemen"), head.get("jabatan")
    rows: list[dict] = []
    for r in range(4, min(ws.max_row, MAX_ROWS) + 1):
        nama = _s(ws.cell(r, col_nama).value) if col_nama else ""
        nik = _nik(ws.cell(r, col_user).value if col_user else "") or _nik(ws.cell(r, col_id).value if col_id else "")
        if not nama and not nik:
            continue
        jab = _s(ws.cell(r, col_jab).value if col_jab else "") or _s(ws.cell(r, col_dept).value if col_dept else "")
        for sc, d in days:
            try:
                dt = date(year, MONTHS_ID[month_name], d)
            except ValueError:
                continue
            status = _s(ws.cell(r, sc).value).upper()
            jin, jout = _clock(ws.cell(r, sc + 1).value), _clock(ws.cell(r, sc + 2).value)
            if status not in ("H",) and not jin:
                continue
            rows.append({"date": dt.isoformat(), "nik": nik, "nama": nama, "hp": "", "jabatan": jab, "tipe": "R",
                         "jam_in": jin, "jam_out": jout, "shift": "", "status": status or "H", "row": r})
    return rows, {"shift": "", "dates": sorted({x["date"] for x in rows})}


def _parse_phl(ws, filename: str) -> tuple[list[dict], dict]:
    title = " ".join(_s(ws.cell(r, 1).value) for r in range(1, 4))
    ms = re.search(r"SHIFT\s+([AB])\b(?:\s*(\d{1,2})[.:](\d{2})\s*-\s*(\d{1,2})[.:](\d{2}))?", title, re.I)
    if not ms:
        raise DailyFileError("File PHL: judul shift (SHIFT A/B) tidak ditemukan.")
    shift = ms.group(1).upper()
    start = f"{int(ms.group(2)):02d}:{ms.group(3)}" if ms.group(2) else ("07:00" if shift == "A" else "19:00")
    dt = _id_date(title) or _id_date(filename.replace("_", " "))
    if dt is None:
        raise DailyFileError("File PHL: tanggal PERIODE tidak ditemukan.")
    hdr_row = next((r for r in range(1, 12) if "nik" in _s(ws.cell(r, 2).value).lower()), 5)
    cols = {_s(ws.cell(hdr_row, c).value).lower(): c for c in range(1, ws.max_column + 1)}
    c_nik, c_nama = cols.get("nik ktp", 2), cols.get("nama", 3)
    c_hp, c_jab, c_jenis = cols.get("nomor hp"), cols.get("jabatan"), cols.get("jenis absen")
    c_in = next((c for c in range(1, ws.max_column + 1) if _s(ws.cell(hdr_row + 3, c).value).lower() == "in"), 8)
    c_out = c_in + 1
    rows: list[dict] = []
    for r in range(hdr_row + 4, min(ws.max_row, MAX_ROWS) + 1):
        nama = _s(ws.cell(r, c_nama).value)
        nik = _nik(ws.cell(r, c_nik).value)
        if not nama and not nik:
            continue
        mark_in = _s(ws.cell(r, c_in).value).upper()
        if not mark_in or mark_in in ("-", "0"):
            continue  # tidak hadir
        jenis = _s(ws.cell(r, c_jenis).value).upper() if c_jenis else "PHL"
        rows.append({"date": dt.isoformat(), "nik": nik, "nama": nama, "hp": _hp(ws.cell(r, c_hp).value) if c_hp else "",
                     "jabatan": _s(ws.cell(r, c_jab).value) if c_jab else "", "tipe": "K" if "KERNET" in jenis else "P",
                     "jam_in": start, "jam_out": "", "shift": shift, "status": "H",
                     "mark_out": _s(ws.cell(r, c_out).value).upper(), "row": r})
    return rows, {"shift": shift, "dates": [dt.isoformat()]}
