"""V53 — Ekspor Excel seluruh absensi proyek dalam 1 Gateway (V59: tampilan via renderer generik export_render).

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


from app.domains.export_templates.render import NoAttendanceData  # noqa: E402,F401  (dipakai bersama renderer generik)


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
    # V59: Jam Out hasil impor harian (dokumen terpisah; entri absensi asli tidak diubah)
    outs: dict[str, dict] = {}
    for day in range(1, day_count + 1):
        dd = f"{day:02d}"
        o = read(f"{prefix}absen_out--{month}-{dd}").get("o")
        if isinstance(o, dict) and o:
            outs[dd] = {str(k): str(v) for k, v in o.items()}
    if outs:
        result["out"] = outs
    return result


def collect_records(projects: list[dict], docs: dict, masters: dict, gw_shifts: list[str], months: list[str],
                    date_from: str | None, date_to: str | None, keep_unnamed: bool = False) -> tuple[list[dict], dict]:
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
        outs = (doc.get("out") if isinstance(doc, dict) else None) or {}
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
                nama_absen = ""
                if not nik:
                    # V59: entri tanpa NIK (hanya nama) ikut diekspor bila template memakai padanan nama
                    if not keep_unnamed or not re.search(r"[A-Za-z]", str(e[0] or "")):
                        continue
                    nama_absen = re.sub(r"\s+", " ", str(e[0])).strip()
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
                key = (nik or "~" + nama_absen.lower(), ds, code, str(e[2]))
                rec = merged.get(key)
                jam_out = (outs.get(f"{d:02d}") or {}).get(f"{e[0]}|{e[2]}") or ""
                if rec is None:
                    merged[key] = {"nik": nik, "date": ds, "jam": jam, "code": code, "shift_name": sname, "basis": basis,
                                   "tipe": str(e[2]), "projects": [p["nama"]], "flags": flags}
                    if jam_out:
                        merged[key]["jam_out"] = jam_out
                    if nama_absen:
                        merged[key]["nama_absen"] = nama_absen
                else:  # NIK sama muncul di beberapa proyek untuk shift yang sama → satu catatan
                    stats["duplicates_merged"] += 1
                    if p["nama"] not in rec["projects"]:
                        rec["projects"].append(p["nama"])
                    if jam and (not rec["jam"] or jam < rec["jam"]):
                        rec["jam"] = jam
                    rec["flags"] = sorted(set(rec["flags"]) | set(flags))
                    if jam_out and (not rec.get("jam_out") or jam_out > rec["jam_out"]):
                        rec["jam_out"] = jam_out
    return list(merged.values()), stats


def build_gw_workbook(*, gw_code: str, gw_name: str, gw_shifts: list[str], projects: list[dict], docs: dict,
                      masters: dict, central: dict, months: list[str], date_from: str | None, date_to: str | None,
                      generated_at: datetime, generated_by: str, definition: dict | None = None,
                      aliases: dict[str, str] | None = None, extra_records: list[dict] | None = None,
                      mask: Any = None, progress: Any = None) -> tuple[bytes, dict]:
    """V59: data terkumpul → definisi template → workbook (renderer generik di export_render).
    Tanpa `definition` dipakai template bawaan "Bawaan V58" (hasil sama dengan ekspor V58)."""
    from app.domains.export_templates import render as R
    defn = definition or None
    keep = bool(((defn or {}).get("pencocokan") or {}).get("padanan_nama"))
    records, stats = collect_records(projects, docs, masters, gw_shifts, months, date_from, date_to, keep_unnamed=keep)
    if extra_records:
        records = records + [dict(r) for r in extra_records]
    if not records:
        raise NoAttendanceData()
    defn = definition or R.builtin_v58()
    pc = defn.get("pencocokan") or {}
    projects = [{**p, "_cfg": shift_from_config(p.get("site", ""), gw_shifts)} for p in projects]
    data = R.prepare(records, stats, projects=projects, masters=masters, central=central, months=months,
                     date_from=date_from, date_to=date_to, gw_code=gw_code, gw_name=gw_name,
                     generated_at=generated_at, generated_by=generated_by, aliases=aliases,
                     doj_from_master=bool(pc.get("doj_dari_master_data")), use_aliases=bool(pc.get("padanan_nama")),
                     progress=progress)
    return R.render(defn, data, mask=mask, progress=progress)
