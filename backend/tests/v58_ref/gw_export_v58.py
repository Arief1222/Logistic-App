"""V53 — Ekspor Excel seluruh absensi proyek dalam 1 GW.

Modul ini murni (tidak membaca database). main.py memuat data dari module_store lalu memanggil
`build_gw_workbook(...)`. Data asli tidak pernah diubah; konversi A/B hanya terjadi pada hasil ekspor.

Aturan kode:
  A = Pagi, B = Malam, A/B = hadir di kedua shift pada tanggal yang sama, ? = shift tidak dapat ditentukan.
Prioritas penentuan shift:
  1. REGULER: selalu berdasarkan jam masuk pada baris IN (04:00–15:59 → A/PAGI; selainnya → B/MALAM).
     Konfigurasi site/GW tidak boleh menimpa jam IN untuk REGULER.
  2. PHL/KERNET: konfigurasi shift proyek, lalu rentang jam masuk sebagai fallback.
  3. Tidak ada jam/konfigurasi yang valid → "?" dan ditandai di sheet PERIKSA.
"""
from __future__ import annotations

import calendar
import json
import re
from datetime import date, datetime
from io import BytesIO
from typing import Any

# Rentang jam masuk bila proyek tidak punya konfigurasi shift (jam:menit, 24 jam).
SHIFT_A_FROM = "04:00"   # masuk 04:00–15:59 → A (Pagi)
SHIFT_B_FROM = "16:00"   # masuk 16:00–03:59 → B (Malam)

MONTH_NAMES = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September",
               "Oktober", "November", "Desember"]
DAY_ABBR = ["SN", "SL", "RB", "KM", "JM", "SB", "MN"]  # Senin..Minggu (date.weekday())
TIPE_LABEL = {"R": "REGULER", "P": "PHL", "K": "KERNET"}


class NoAttendanceData(Exception):
    """Tidak ada absensi valid pada GW/periode yang dipilih."""


def _minutes(jam: Any) -> int | None:
    m = re.fullmatch(r"\s*(\d{1,2})[:.](\d{2})(?::\d{2})?\s*", str(jam or ""))
    if not m:
        return None
    h, mi = int(m.group(1)), int(m.group(2))
    return h * 60 + mi if h < 24 and mi < 60 else None


_A_FROM, _B_FROM = _minutes(SHIFT_A_FROM), _minutes(SHIFT_B_FROM)


def shift_from_hour(jam: Any) -> str | None:
    """A/B berdasarkan jam masuk; None bila jam kosong/tidak valid (tidak ditebak)."""
    mnt = _minutes(jam)
    if mnt is None:
        return None
    return "A" if _A_FROM <= mnt < _B_FROM else "B"


def shift_from_config(site: str, gw_shifts: list[str]) -> tuple[str, str] | None:
    """Shift dari konfigurasi proyek. Mengembalikan (kode, nama). Kode A/B untuk Pagi/Malam,
    selain itu kode = nama shift apa adanya (ditampilkan di sheet SHIFT LAIN). None bila proyek tanpa shift."""
    s = str(site or "").strip().upper()
    if not s:
        return None
    has_pagi, has_malam = bool(re.search(r"\bPAGI\b", s)), bool(re.search(r"\bMALAM\b", s))
    if has_pagi and not has_malam:
        return "A", "PAGI"
    if has_malam and not has_pagi:
        return "B", "MALAM"
    if s in {str(x).strip().upper() for x in gw_shifts or []}:
        return s, s  # shift terdaftar di GW tetapi bukan Pagi/Malam
    return None


def _norm_nik(v: Any) -> str:
    return re.sub(r"\D", "", str(v or ""))


def _parse_date(v: Any) -> date | None:
    s = str(v or "").strip()
    for fmt in ("%Y-%m-%d", "%d/%m/%Y", "%d-%m-%Y"):
        try:
            return datetime.strptime(s[:10], fmt).date()
        except ValueError:
            continue
    return None



def load_attendance_doc(conn: Any, prefix: str, month: str) -> dict:
    """Muat data absensi bulanan beserta shard harian absen_d yang dipakai modul."""
    def read(doc_id: str) -> dict:
        from app.domains.projects import store as project_store  # V58: dokumen absensi bisa tersimpan per baris
        value = project_store.get(conn, "absensi", doc_id)
        return value if isinstance(value, dict) else {}

    doc = read(f"{prefix}absen--{month}")
    result = dict(doc)
    days = dict(doc.get("days") or {})
    try:
        year, mon = (int(x) for x in month.split("-", 1))
        day_count = calendar.monthrange(year, mon)[1]
    except (TypeError, ValueError):
        result["days"] = days
        return result

    for day in range(1, day_count + 1):
        dd = f"{day:02d}"
        shard = read(f"{prefix}absen_d--{month}-{dd}")
        if not shard:
            continue
        entries = shard.get("e")
        if isinstance(entries, list):
            if entries:
                days[dd] = entries
            else:
                days.pop(dd, None)
    result["days"] = days
    return result


def collect_records(projects: list[dict], docs: dict, masters: dict, gw_shifts: list[str], months: list[str],
                    date_from: str | None, date_to: str | None) -> tuple[list[dict], dict]:
    """Gabungkan absensi semua proyek GW menjadi catatan unik (nik, tanggal, shift)."""
    merged: dict[tuple, dict] = {}
    stats = {"excluded_override": 0, "raw_entries": 0, "duplicates_merged": 0}
    for p in projects:
        month, prefix = p["bulan"], p["prefix"]
        if month not in months:
            continue
        doc = docs.get((prefix, month)) or {}
        days = doc.get("days") if isinstance(doc, dict) else None
        ov = (doc.get("ov") if isinstance(doc, dict) else None) or {}
        cfg = shift_from_config(p.get("site", ""), gw_shifts)
        for dd, entries in sorted((days or {}).items()):
            if not re.fullmatch(r"\d{1,2}", str(dd)):
                continue
            d = int(dd)
            if d < 1 or d > calendar.monthrange(int(month[:4]), int(month[5:7]))[1]:
                continue
            ds = f"{month}-{d:02d}"
            if (date_from and ds < date_from) or (date_to and ds > date_to):
                continue
            for e in entries or []:
                if not isinstance(e, (list, tuple)) or len(e) < 3:
                    continue
                nik = _norm_nik(e[0])
                if not nik:
                    continue
                stats["raw_entries"] += 1
                if ov.get(f"{e[0]}|{d:02d}"):  # ditandai tidak hadir / diganti status oleh petugas
                    stats["excluded_override"] += 1
                    continue
                jam = str(e[1] or "").strip()
                flags: list[str] = []
                by_hour = shift_from_hour(jam)
                tipe_norm = str(e[2] or "").strip().upper()
                is_reguler = tipe_norm in {"R", "REG", "REGULER"}
                if jam and by_hour is None:
                    flags.append("Format jam masuk (IN) tidak valid")
                if is_reguler:
                    # REGULER ditentukan hanya dari jam IN pada record absensi.
                    # Site proyek/GW tidak boleh memaksa PAGI/MALAM karena bisa
                    # membuat karyawan yang check-in malam tercatat sebagai pagi.
                    if by_hour:
                        code, sname, basis = by_hour, "PAGI" if by_hour == "A" else "MALAM", "Jam masuk (IN)"
                    else:
                        code, sname, basis = "?", "TIDAK DIKETAHUI", "Jam masuk (IN) tidak tersedia"
                        flags.append("Jam masuk (IN) kosong/tidak valid; shift REGULER tidak dapat ditentukan")
                elif cfg:
                    code, sname, basis = cfg[0], cfg[1], "Konfigurasi proyek"
                    if cfg[0] in ("A", "B") and by_hour and by_hour != cfg[0]:
                        flags.append(f"Jam masuk {jam} tidak sesuai shift proyek {cfg[1]}")
                elif by_hour:
                    code, sname, basis = by_hour, "PAGI" if by_hour == "A" else "MALAM", "Jam masuk (IN)"
                else:
                    code, sname, basis = "?", "TIDAK DIKETAHUI", "Tidak ada"
                    flags.append("Jam masuk kosong dan proyek tanpa konfigurasi shift")
                key = (nik, ds, code, str(e[2]))
                rec = merged.get(key)
                if rec is None:
                    merged[key] = {"nik": nik, "date": ds, "jam": jam, "code": code, "shift_name": sname, "basis": basis,
                                   "tipe": str(e[2]), "projects": [p["nama"]], "flags": flags}
                else:  # NIK sama muncul di beberapa proyek untuk shift yang sama → satu catatan
                    stats["duplicates_merged"] += 1
                    if p["nama"] not in rec["projects"]:
                        rec["projects"].append(p["nama"])
                    if jam and (not rec["jam"] or jam < rec["jam"]):
                        rec["jam"] = jam
                    rec["flags"] = sorted(set(rec["flags"]) | set(flags))
    return list(merged.values()), stats


def build_gw_workbook(*, gw_code: str, gw_name: str, gw_shifts: list[str], projects: list[dict], docs: dict,
                      masters: dict, central: dict, months: list[str], date_from: str | None, date_to: str | None,
                      generated_at: datetime, generated_by: str) -> tuple[bytes, dict]:
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
    from openpyxl.utils import get_column_letter as L

    records, stats = collect_records(projects, docs, masters, gw_shifts, months, date_from, date_to)
    if not records:
        raise NoAttendanceData()

    # ---- identitas karyawan: master pusat (nama) + master proyek GW (DOJ/divisi), per NIK ----
    ident: dict[str, dict] = {}
    for p in projects:
        for m in masters.get(p["prefix"]) or []:
            nik = _norm_nik(m.get("nik"))
            if not nik:
                continue
            cur = ident.setdefault(nik, {"nama": "", "doj": "", "divisi": "", "tipe": ""})
            cur["nama"] = cur["nama"] or str(m.get("nama") or "").strip()
            doj = str(m.get("doj") or "").strip()
            if doj and (not cur["doj"] or doj < cur["doj"]):
                cur["doj"] = doj
            cur["divisi"] = cur["divisi"] or str(m.get("catatan") or "").strip().upper()
            cur["tipe"] = cur["tipe"] or str(m.get("tipe") or "").strip().upper()
    for r in records:
        if r["nik"] not in ident:
            ident[r["nik"]] = {"nama": "", "doj": "", "divisi": "", "tipe": ""}

    check: list[list[Any]] = []  # sheet PERIKSA
    emp_flags: dict[str, list[str]] = {}
    for nik, info in ident.items():
        if not any(r["nik"] == nik for r in records):
            continue
        fl = []
        central_name = central.get(nik)
        if central_name is None:
            fl.append("NIK tidak ditemukan di master karyawan pusat")
        if central_name:
            info["nama"] = central_name  # master pusat adalah rujukan nama
        info["divisi"] = info["divisi"] or info["tipe"]  # divisi = jabatan di master GW, jika kosong pakai tipe (REGULER/PHL/KERNET)
        missing = [lbl for lbl, key in (("nama", "nama"), ("DOJ", "doj"), ("divisi", "divisi")) if not info[key]]
        if missing:
            fl.append("Data belum lengkap: " + ", ".join(missing))
        if len(nik) != 16:
            fl.append("NIK bukan 16 digit")
        emp_flags[nik] = fl
        for f in fl:
            check.append([nik, info["nama"] or "(tidak ada di master)", "", "", f, "Karyawan"])
    for r in records:
        for f in r["flags"]:
            check.append([r["nik"], ident[r["nik"]]["nama"] or "(tidak ada di master)", r["date"], r["jam"], f,
                          "; ".join(r["projects"])])

    # ---- gaya ----
    FONT = "Arial"
    f_base, f_bold = Font(name=FONT, size=10), Font(name=FONT, size=10, bold=True)
    f_head = Font(name=FONT, size=10, bold=True, color="FFFFFF")
    green = PatternFill("solid", fgColor="176B52")
    fills = {"A": PatternFill("solid", fgColor="FFF2CC"), "B": PatternFill("solid", fgColor="DDEBF7"),
             "A/B": PatternFill("solid", fgColor="E2EFDA"), "?": PatternFill("solid", fgColor="F8CBAD")}
    weekend = PatternFill("solid", fgColor="2F8F6F")
    thin = Side(style="thin", color="BFBFBF")
    box = Border(left=thin, right=thin, top=thin, bottom=thin)
    center = Alignment(horizontal="center", vertical="center", wrap_text=True)
    left = Alignment(horizontal="left", vertical="center")

    periode_label = (f"{date_from} s/d {date_to}" if date_from or date_to else
                     ", ".join(f"{MONTH_NAMES[int(m[5:7]) - 1].upper()} {m[:4]}" for m in months))
    gen = generated_at.strftime("%d/%m/%Y %H:%M") + " WIB"

    wb = Workbook()
    wb.remove(wb.active)
    matrix_ranges: list[tuple[str, int, int]] = []  # (sheet, first_row, last_row)
    custom_recs = [r for r in records if r["code"] not in ("A", "B", "?")]
    matrix_recs = [r for r in records if r["code"] in ("A", "B", "?")]

    tipe_order = [t for t in ("R", "P", "K") if any(r["tipe"] == t for r in matrix_recs)] + \
        sorted({r["tipe"] for r in matrix_recs} - {"R", "P", "K"})
    sheet_jobs = [(m_, t_) for m_ in months for t_ in tipe_order]  # PHL & Reguler dipisah per sheet
    for month, tipe in sheet_jobs:
        mrecs = [r for r in matrix_recs if r["date"].startswith(month) and r["tipe"] == tipe]
        if not mrecs:
            continue
        tlabel = TIPE_LABEL.get(tipe, tipe or "LAIN")
        y, mo = int(month[:4]), int(month[5:7])
        ndays = calendar.monthrange(y, mo)[1]
        ws = wb.create_sheet(f"{tlabel} {month}")
        ws.sheet_view.showGridLines = False
        last_col = 41  # AO
        ws.merge_cells(start_row=1, start_column=1, end_row=1, end_column=37)
        ws["A1"] = f"ABSENSI KARYAWAN {tlabel} {gw_name} — {MONTH_NAMES[mo - 1].upper()} {y}"
        ws["A1"].font = Font(name=FONT, size=14, bold=True)
        ws["A1"].alignment = left
        ws["A2"] = f"Periode: {periode_label}   |   Kode: A = Pagi, B = Malam, A/B = dua shift pada hari yang sama, ? = shift tidak diketahui (perlu diperiksa)"
        ws["A3"] = f"Dibuat: {gen} oleh {generated_by or '-'}   |   Total hadir = jumlah hari unik berkehadiran (bukan jumlah shift)"
        for c in ("A2", "A3"):
            ws[c].font = Font(name=FONT, size=9, italic=True)
        heads = ["NO", "NIK", "NAMA", "DOJ", "DIVISI"]
        for i, h in enumerate(heads, start=1):
            ws.merge_cells(start_row=5, start_column=i, end_row=7, end_column=i)
            ws.cell(5, i, h)
        ws.merge_cells(start_row=5, start_column=6, end_row=5, end_column=36)
        ws.cell(5, 6, f"TANGGAL — {MONTH_NAMES[mo - 1].upper()} {y}")
        tails = {37: "TOTAL HADIR", 38: "SHIFT A (PAGI)", 39: "SHIFT B (MALAM)", 40: "ASAL PROYEK", 41: "CATATAN"}
        for c, h in tails.items():
            ws.merge_cells(start_row=5, start_column=c, end_row=7, end_column=c)
            ws.cell(5, c, h)
        for d in range(1, 32):
            c = 5 + d
            if d <= ndays:
                ws.cell(6, c, d)
                ws.cell(7, c, DAY_ABBR[date(y, mo, d).weekday()])
        for r_ in range(5, 8):
            for c in range(1, last_col + 1):
                cell = ws.cell(r_, c)
                cell.font, cell.fill, cell.alignment, cell.border = f_head, green, center, box
                if 6 <= c <= 36 and r_ >= 6 and c - 5 <= ndays and date(y, mo, c - 5).weekday() == 6:
                    cell.fill = weekend

        by_nik: dict[str, dict] = {}
        for r in mrecs:
            by_nik.setdefault(r["nik"], {})
        for r in mrecs:
            d = int(r["date"][8:10])
            by_nik[r["nik"]].setdefault(d, set()).add(r["code"])
        proj_of: dict[str, list[str]] = {}
        for r in mrecs:
            for pn in r["projects"]:
                if pn not in proj_of.setdefault(r["nik"], []):
                    proj_of[r["nik"]].append(pn)
        order = sorted(by_nik, key=lambda n: ((ident[n]["nama"] or "~").casefold(), n))
        row = 8
        first = row
        for no, nik in enumerate(order, start=1):
            info = ident[nik]
            ws.cell(row, 1, no)
            ws.cell(row, 2, nik).number_format = "@"
            ws.cell(row, 3, info["nama"] or "(tidak ada di master)")
            doj = _parse_date(info["doj"])
            ws.cell(row, 4, doj if doj else (info["doj"] or ""))
            if doj:
                ws.cell(row, 4).number_format = "DD/MM/YYYY"
            ws.cell(row, 5, info["divisi"] or tlabel)
            for d, codes in by_nik[nik].items():
                txt = "/".join(sorted(codes, key=lambda x: "AB?".index(x)))
                cell = ws.cell(row, 5 + d, txt)
                cell.fill = fills.get(txt, fills["?"] if "?" in txt else fills["A/B"])
            rng = f"F{row}:AJ{row}"
            ws.cell(row, 37, f'=SUMPRODUCT(--(LEN({rng})>0))')
            ws.cell(row, 38, f'=COUNTIF({rng},"*A*")')
            ws.cell(row, 39, f'=COUNTIF({rng},"*B*")')
            ws.cell(row, 40, "; ".join(proj_of.get(nik, [])))
            ws.cell(row, 41, "; ".join(emp_flags.get(nik, [])))
            for c in range(1, last_col + 1):
                cell = ws.cell(row, c)
                cell.font = f_bold if c in (37, 38, 39) else f_base
                cell.border = box
                cell.alignment = left if c in (3, 5, 40, 41) else center
            if emp_flags.get(nik):
                ws.cell(row, 41).fill = fills["?"]
            row += 1
        last = row - 1
        matrix_ranges.append((ws.title, first, last))
        # baris total per tanggal
        ws.merge_cells(start_row=row, start_column=1, end_row=row, end_column=5)
        ws.cell(row, 1, "TOTAL KEHADIRAN PER TANGGAL")
        for d in range(1, ndays + 1):
            col = L(5 + d)
            ws.cell(row, 5 + d, f'=SUMPRODUCT(--(LEN({col}{first}:{col}{last})>0))')
        for c, col in ((37, "AK"), (38, "AL"), (39, "AM")):
            ws.cell(row, c, f"=SUM({col}{first}:{col}{last})")
        for c in range(1, last_col + 1):
            cell = ws.cell(row, c)
            cell.font, cell.border = f_bold, box
            cell.fill = PatternFill("solid", fgColor="E7E6E6")
            cell.alignment = center
        ws.cell(row + 2, 1, "Keterangan: total shift A/B menghitung hari yang memuat kode tersebut, sehingga hari A/B dihitung di keduanya; "
                            "total hadir menghitung hari unik.").font = Font(name=FONT, size=9, italic=True)
        widths = {1: 5, 2: 19, 3: 32, 4: 11, 5: 14, 37: 11, 38: 10, 39: 10, 40: 34, 41: 46}
        for c in range(1, last_col + 1):
            ws.column_dimensions[L(c)].width = widths.get(c, 4.2)
        ws.row_dimensions[5].height = 22
        ws.freeze_panes = "F8"
        ws.page_setup.orientation = "landscape"
        ws.page_setup.paperSize = 9
        ws.page_setup.fitToWidth = 1
        ws.page_setup.fitToHeight = 0
        ws.sheet_properties.pageSetUpPr.fitToPage = True
        ws.print_title_rows = "5:7"
        ws.print_area = f"A1:AM{row + 2}"
        ws.page_margins.left = ws.page_margins.right = 0.3
        ws.oddFooter.center.text = "Halaman &P dari &N"

    # ---- SHIFT LAIN: shift selain Pagi/Malam ----
    if custom_recs:
        ws = wb.create_sheet("SHIFT LAIN")
        ws.append([f"SHIFT SELAIN PAGI/MALAM — {gw_name} — {periode_label}"])
        ws["A1"].font = Font(name=FONT, size=12, bold=True)
        ws.append(["Jam keluar tidak disimpan oleh modul absensi sehingga ditampilkan '-'."])
        ws["A2"].font = Font(name=FONT, size=9, italic=True)
        ws.append([])
        hdr = ["NO", "NIK", "NAMA", "SHIFT", "TANGGAL", "JAM MASUK", "JAM KELUAR", "STATUS", "ASAL PROYEK"]
        ws.append(hdr)
        for c in range(1, len(hdr) + 1):
            cell = ws.cell(4, c)
            cell.font, cell.fill, cell.alignment, cell.border = f_head, green, center, box
        for i, r in enumerate(sorted(custom_recs, key=lambda r: (r["shift_name"], r["date"], r["nik"])), start=1):
            ws.append([i, r["nik"], ident[r["nik"]]["nama"] or "(tidak ada di master)", r["shift_name"], r["date"],
                       r["jam"], "-", "Hadir", "; ".join(r["projects"])])
            for c in range(1, 10):
                ws.cell(4 + i, c).font, ws.cell(4 + i, c).border = f_base, box
            ws.cell(4 + i, 2).number_format = "@"
        n = len(custom_recs)
        ws.cell(5 + n, 1, "TOTAL KEHADIRAN")
        ws.cell(5 + n, 8, f"=COUNTA(H5:H{4 + n})")
        for c in (1, 8):
            ws.cell(5 + n, c).font = f_bold
        for c, w in zip("ABCDEFGHI", (5, 19, 32, 14, 12, 11, 11, 10, 40)):
            ws.column_dimensions[c].width = w
        ws.freeze_panes = "A5"

    # ---- RINCIAN ----
    ws = wb.create_sheet("RINCIAN")
    hdr = ["NIK", "NAMA", "TANGGAL", "KODE", "SHIFT", "JAM MASUK", "CARA PENENTUAN SHIFT", "TIPE", "ASAL PROYEK", "CATATAN"]
    ws.append(hdr)
    for c in range(1, len(hdr) + 1):
        cell = ws.cell(1, c)
        cell.font, cell.fill, cell.alignment, cell.border = f_head, green, center, box
    for r in sorted(records, key=lambda r: ((ident[r["nik"]]["nama"] or "~").casefold(), r["nik"], r["date"], r["code"])):
        ws.append([r["nik"], ident[r["nik"]]["nama"] or "(tidak ada di master)", r["date"], r["code"], r["shift_name"],
                   r["jam"] or "-", r["basis"], TIPE_LABEL.get(r["tipe"], r["tipe"]), "; ".join(r["projects"]), "; ".join(r["flags"])])
        for c in range(1, 11):
            ws.cell(ws.max_row, c).font, ws.cell(ws.max_row, c).border = f_base, box
        ws.cell(ws.max_row, 1).number_format = "@"
    ws.freeze_panes = "A2"
    ws.auto_filter.ref = f"A1:J{max(2, ws.max_row)}"
    for c, w in zip("ABCDEFGHIJ", (19, 32, 12, 7, 18, 11, 22, 10, 36, 50)):
        ws.column_dimensions[c].width = w

    # ---- PERIKSA ----
    ws = wb.create_sheet("PERIKSA")
    hdr = ["NIK", "NAMA", "TANGGAL", "JAM MASUK", "MASALAH", "PROYEK / KETERANGAN"]
    ws.append(hdr)
    for c in range(1, len(hdr) + 1):
        cell = ws.cell(1, c)
        cell.font, cell.fill, cell.alignment, cell.border = f_head, green, center, box
    if check:
        for row_ in check:
            ws.append(row_)
            for c in range(1, 7):
                ws.cell(ws.max_row, c).font, ws.cell(ws.max_row, c).border = f_base, box
            ws.cell(ws.max_row, 1).number_format = "@"
    else:
        ws.append(["Tidak ada data yang perlu diperiksa."])
    ws.freeze_panes = "A2"
    for c, w in zip("ABCDEF", (19, 32, 12, 11, 58, 40)):
        ws.column_dimensions[c].width = w

    # ---- RINGKASAN (sheet pertama) ----
    ws = wb.create_sheet("RINGKASAN", 0)
    ws.sheet_view.showGridLines = False
    ws["A1"] = f"REKAP ABSENSI SELURUH PROYEK — {gw_name}"
    ws["A1"].font = Font(name=FONT, size=14, bold=True)
    for i, t in enumerate([f"Periode: {periode_label}", f"Dibuat: {gen} oleh {generated_by or '-'}",
                           f"Aturan kode: A = Pagi, B = Malam. Prioritas: (1) konfigurasi shift proyek, "
                           f"(2) jam masuk {SHIFT_A_FROM}–15:59 → A, di luar itu → B, (3) tidak diketahui → '?' (tidak ditebak). "
                           f"Data asli tidak diubah."], start=2):
        ws.cell(i, 1, t).font = Font(name=FONT, size=10, italic=(i == 4))
    r0 = 6
    for c, h in enumerate(["PROYEK", "SITE / SHIFT", "PERIODE", "SHIFT TERKONFIGURASI", "KARYAWAN BERABSEN", "CATATAN ABSENSI"], start=1):
        cell = ws.cell(r0, c, h)
        cell.font, cell.fill, cell.alignment, cell.border = f_head, green, center, box
    row = r0 + 1
    seen_p = set()
    for p in projects:
        if p["bulan"] not in months or (p["prefix"], p["bulan"]) in seen_p:
            continue
        seen_p.add((p["prefix"], p["bulan"]))
        cfg = shift_from_config(p.get("site", ""), gw_shifts)
        niks = {r["nik"] for r in records if p["nama"] in r["projects"]}
        n_rec = sum(1 for r in records if p["nama"] in r["projects"])
        vals = [p["nama"], p.get("site") or "(tanpa site)", p["bulan"],
                (f"{cfg[1]} → {cfg[0] if cfg[0] in ('A', 'B') else 'detail'}" if cfg else "Tidak ada (pakai jam masuk)"),
                len(niks), n_rec]
        for c, v in enumerate(vals, start=1):
            cell = ws.cell(row, c, v)
            cell.font, cell.border = f_base, box
            cell.alignment = left if c <= 4 else center
        row += 1
    row += 1
    ws.cell(row, 1, "TOTAL").font = f_bold
    row += 1
    sum_a = "+".join(f"SUM('{s}'!AL{a}:AL{b})" for s, a, b in matrix_ranges) or "0"
    sum_b = "+".join(f"SUM('{s}'!AM{a}:AM{b})" for s, a, b in matrix_ranges) or "0"
    sum_h = "+".join(f"SUM('{s}'!AK{a}:AK{b})" for s, a, b in matrix_ranges) or "0"
    both = sum(1 for k in {(r["nik"], r["date"]) for r in matrix_recs}
               if {r["code"] for r in matrix_recs if (r["nik"], r["date"]) == k} >= {"A", "B"})
    per_tipe = [(f"Catatan hadir {TIPE_LABEL.get(t, t)} (hari-shift unik)", sum(1 for r in matrix_recs if r["tipe"] == t), None) for t in tipe_order]
    items = per_tipe + [("Karyawan unik berabsen", len({r["nik"] for r in records}), None),
             ("Total hari hadir semua sheet (REGULER + PHL; orang yang sama di dua sheet dihitung di tiap sheet)", f"={sum_h}", None),
             ("Total shift A (Pagi) — hari yang memuat A", f"={sum_a}", None),
             ("Total shift B (Malam) — hari yang memuat B", f"={sum_b}", None),
             ("Hari dengan A/B (dua shift)", both, None),
             ("Hadir di shift selain Pagi/Malam (sheet SHIFT LAIN)", len(custom_recs), None),
             ("Catatan dengan shift '?' (perlu diperiksa)", sum(1 for r in records if r["code"] == "?"), None),
             ("Catatan dikecualikan (status override petugas)", stats["excluded_override"], None),
             ("Catatan duplikat yang digabung (NIK sama di banyak proyek)", stats["duplicates_merged"], None)]
    for lbl, val, _ in items:
        ws.cell(row, 1, lbl).font = f_base
        cell = ws.cell(row, 5, val)
        cell.font, cell.alignment = f_bold, center
        for c in range(1, 6):
            ws.cell(row, c).border = box
        row += 1
    for c, w in zip("ABCDEF", (46, 20, 12, 34, 18, 18)):
        ws.column_dimensions[c].width = w
    ws.page_setup.orientation = "landscape"
    ws.page_setup.paperSize = 9
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 0
    ws.sheet_properties.pageSetUpPr.fitToPage = True

    buf = BytesIO()
    wb.save(buf)
    out_stats = {"projects": len(seen_p), "employees": len({r["nik"] for r in records}), "records": len(records),
                 "shift_a": sum(1 for r in records if r["code"] == "A"), "shift_b": sum(1 for r in records if r["code"] == "B"),
                 "unknown": sum(1 for r in records if r["code"] == "?"), "custom": len(custom_recs), **stats}
    return buf.getvalue(), out_stats
