"""V59 — Renderer generik ekspor absensi (Bagian B).

Alur:  catatan absensi terkumpul (gw_export.collect_records / sumber SCM) + Master Data
       → `prepare()` (identitas, pencocokan, daftar PERIKSA)
       → `render()` menurut definisi template (JSON)  → .xlsx (openpyxl).

Modul ini murni: tidak membaca database dan tidak pernah mengubah data absensi. Logika penentuan shift
tetap hanya di gw_export.collect_records(); renderer hanya memetakan kode shift yang sudah ditentukan.

Template bawaan `BUILTIN_V58` menghasilkan workbook yang sama dengan ekspor V58 (isi, rumus, gaya,
gabungan sel, lebar kolom, pengaturan cetak) — diuji di tests/test_v59_export_templates.py.
"""
from __future__ import annotations

import calendar
import copy
import re
from datetime import date, datetime
from io import BytesIO
from typing import Any, Callable

MONTH_NAMES = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September",
               "Oktober", "November", "Desember"]
DAY_ABBR = ["SN", "SL", "RB", "KM", "JM", "SB", "MN"]  # Senin..Minggu (date.weekday())
TIPE_LABEL = {"R": "REGULER", "P": "PHL", "K": "KERNET"}
TIPE_CODE = {v: k for k, v in TIPE_LABEL.items()}
NOT_IN_MASTER = "(tidak ada di master)"
SHIFT_A_FROM = "04:00"
SHEET_NAME_BAD = re.compile(r"[\[\]:*?/\\]")

# Kolom identitas yang bisa dipilih. Nilai: (judul bawaan, lebar bawaan, rata kiri?, sumber, disamarkan?)
IDENT_COLUMNS: dict[str, tuple[str, float, bool, str, bool]] = {
    "NO": ("NO", 5, False, "no", False),
    "NIK": ("NIK", 19, False, "nik", False),
    "NAMA": ("NAMA", 32, True, "nama", False),
    "DOJ": ("DOJ", 11, False, "doj", False),
    "DIVISI": ("DIVISI", 14, True, "divisi", False),
    "JABATAN": ("JABATAN", 16, True, "jabatan", False),
    "TIPE": ("TIPE", 10, False, "tipe_label", False),
    "SITE": ("SITE", 18, True, "site", False),
    "PERUSAHAAN": ("PERUSAHAAN", 18, True, "perusahaan", False),
    "NO_HP": ("NO HP", 15, False, "no_hp", True),
    "BANK": ("BANK", 10, False, "bank", False),
    "NO_REKENING": ("NO REKENING", 18, False, "no_rekening", True),
    "PEMILIK_REKENING": ("NAMA PEMILIK REKENING", 26, True, "pemilik_rekening", False),
}
INFO_COLUMNS = {"asal_proyek": ("ASAL PROYEK", 34), "catatan": ("CATATAN", 46), "nama_absen": ("NAMA DI ABSENSI", 26)}
DATE_MODES = ("kode_shift", "hadir", "rentang_jam", "jam_in_out", "lembur_jam")


class NoAttendanceData(Exception):
    """Tidak ada absensi pada periode/filter yang dipilih."""


def _hex(c: Any, default: str) -> str:
    s = str(c or "").strip().lstrip("#").upper()
    return s if re.fullmatch(r"[0-9A-F]{6}", s) else default


def _minutes(jam: Any) -> int | None:
    m = re.fullmatch(r"\s*(\d{1,2})[:.](\d{2})(?::\d{2})?\s*", str(jam or ""))
    if not m:
        return None
    h, mi = int(m.group(1)), int(m.group(2))
    return h * 60 + mi if h < 24 and mi < 60 else None


def _parse_date(v: Any) -> date | None:
    s = str(v or "").strip()
    for fmt in ("%Y-%m-%d", "%d/%m/%Y", "%d-%m-%Y"):
        try:
            return datetime.strptime(s[:10], fmt).date()
        except ValueError:
            pass
    return None


def name_key(name: Any) -> str:
    """Kunci pencocokan nama: huruf kecil, tanpa tanda baca/spasi ganda."""
    return re.sub(r"\s+", " ", re.sub(r"[^0-9a-z ]+", " ", str(name or "").lower())).strip()


def _default_mask(field: str, value: Any) -> str:
    text = str(value or "")
    if not text:
        return ""
    return "••••" if len(text) <= 4 else "•" * min(8, len(text) - 4) + text[-4:]


# ----------------------------------------------------------------------------------------------------
# Template bawaan: format ekspor V58 (jangan diubah — uji identitas membandingkannya dengan V58)
# ----------------------------------------------------------------------------------------------------
BUILTIN_V58: dict[str, Any] = {
    "skema": 1,
    "keterangan": "Format ekspor V58 (Rekap absensi seluruh proyek dalam 1 Gateway).",
    "pencocokan": {"padanan_nama": False, "doj_dari_master_data": False},
    "sheet_periksa": True,
    "gaya": {
        "font": "Arial", "ukuran": 10, "warna_header": "176B52", "warna_teks_header": "FFFFFF",
        "warna_akhir_pekan": "2F8F6F", "warna_total": "E7E6E6", "warna_garis": "BFBFBF",
        "warna_kode": {"A": "FFF2CC", "B": "DDEBF7", "A/B": "E2EFDA", "?": "F8CBAD"},
        "warna_gabungan": "E2EFDA", "freeze": True, "tinggi_header": 22,
        "cetak": {"orientasi": "landscape", "kertas": 9, "muat_lebar": True, "margin_samping": 0.3, "nomor_halaman": True},
    },
    "sheets": [
        {"id": "ringkasan", "jenis": "ringkasan", "nama_sheet": "RINGKASAN",
         "judul": [{"teks": "REKAP ABSENSI SELURUH PROYEK — {gw_nama}"}]},
        {"id": "matriks", "jenis": "matriks", "nama_sheet": "{tipe} {ym}", "ulang": "bulan_tipe",
         "filter": {"tipe": [], "divisi": [], "proyek": []},
         "judul": [
             {"teks": "ABSENSI KARYAWAN {tipe} {gw_nama} — {BULAN} {tahun}", "gaya": "judul", "gabung": True},
             {"teks": "Periode: {periode}   |   Kode: A = Pagi, B = Malam, A/B = dua shift pada hari yang sama, ? = shift tidak diketahui (perlu diperiksa)", "gaya": "catatan"},
             {"teks": "Dibuat: {dibuat} oleh {oleh}   |   Total hadir = jumlah hari unik berkehadiran (bukan jumlah shift)", "gaya": "catatan"},
         ],
         "baris_total_atas": {"aktif": False, "label": "TOTAL"},
         "kolom_identitas": [{"kunci": "NO"}, {"kunci": "NIK"}, {"kunci": "NAMA"}, {"kunci": "DOJ"}, {"kunci": "DIVISI"}],
         "kolom_tanggal": {"mode": "kode_shift", "jumlah": "31", "lebar": 4.2, "judul": "TANGGAL — {BULAN} {tahun}",
                           "peta_kode": {"jenis": "shift_ab", "kode_tidak_pasti": "?"}},
         "kolom_ringkasan": [
             {"kunci": "total_hadir", "judul": "TOTAL HADIR", "lebar": 11, "rumus": "hari_unik"},
             {"kunci": "hitung_kode", "kode": "A", "judul": "SHIFT A (PAGI)", "lebar": 10, "cocok": "mengandung"},
             {"kunci": "hitung_kode", "kode": "B", "judul": "SHIFT B (MALAM)", "lebar": 10, "cocok": "mengandung"},
         ],
         "kolom_nilai": {"aktif": False},
         "kolom_info": [{"kunci": "asal_proyek"}, {"kunci": "catatan"}],
         "rekap_bawah": {"total_per_tanggal": {"aktif": True, "label": "TOTAL KEHADIRAN PER TANGGAL"}, "per_kode": [],
                         "total_lembur": {"aktif": False},
                         "keterangan": "Keterangan: total shift A/B menghitung hari yang memuat kode tersebut, sehingga hari A/B dihitung di keduanya; total hadir menghitung hari unik."}},
        {"id": "shift_lain", "jenis": "shift_lain", "nama_sheet": "SHIFT LAIN"},
        {"id": "rincian", "jenis": "rincian", "nama_sheet": "RINCIAN"},
        {"id": "periksa", "jenis": "periksa", "nama_sheet": "PERIKSA"},
    ],
}


def builtin_v58() -> dict[str, Any]:
    return copy.deepcopy(BUILTIN_V58)


# ----------------------------------------------------------------------------------------------------
# Persiapan data: identitas karyawan + pencocokan + PERIKSA
# ----------------------------------------------------------------------------------------------------
def _central_info(v: Any) -> dict[str, str] | None:
    if v is None:
        return None
    if isinstance(v, dict):
        return {k: str(v.get(k) or "") for k in ("nama", "doj", "jabatan", "site", "perusahaan", "no_hp", "bank",
                                                  "no_rekening", "pemilik_rekening")}
    return {"nama": str(v or "")}


def prepare(records: list[dict], stats: dict, *, projects: list[dict], masters: dict, central: dict,
            months: list[str], date_from: str | None, date_to: str | None, gw_code: str, gw_name: str,
            generated_at: datetime, generated_by: str, aliases: dict[str, str] | None = None,
            doj_from_master: bool = False, use_aliases: bool = False, progress: Any = None) -> dict[str, Any]:
    """Susun identitas per NIK. `central` = Master Data Karyawan: nik → nama (str) atau dict detail.
    `aliases` = padanan nama (kunci nama → NIK) untuk catatan tanpa NIK (bila `use_aliases`)."""
    records = [dict(r) for r in records]
    aliases = aliases or {}
    # pencocokan catatan tanpa NIK lewat padanan nama
    for r in records:
        if r.get("nik"):
            continue
        nm = str(r.get("nama_absen") or "").strip()
        nik = aliases.get(name_key(nm)) if use_aliases and nm else None
        if nik:
            r["nik"], r["matched_by"] = nik, "padanan nama"
        else:
            r["nik"] = "~" + (name_key(nm) or "tanpa-nama")
            r["unmatched"] = True
    ident: dict[str, dict] = {}
    for p in projects:
        for m in masters.get(p["prefix"]) or []:
            nik = re.sub(r"\D", "", str(m.get("nik") or ""))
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
        if r.get("unmatched") and not ident[r["nik"]]["nama"]:
            ident[r["nik"]]["nama"] = str(r.get("nama_absen") or "").strip()
            ident[r["nik"]]["nama_absen"] = ident[r["nik"]]["nama"]
            ident[r["nik"]]["unmatched"] = True
        elif r.get("nama_absen"):
            ident[r["nik"]].setdefault("nama_absen", str(r["nama_absen"]).strip())

    check: list[list[Any]] = []
    emp_flags: dict[str, list[str]] = {}
    rec_niks = {r["nik"] for r in records}
    if progress:
        progress.stage(2, 4, "Mencocokkan karyawan dengan Master Data", items=len(rec_niks), unit="karyawan")
    for nik, info in ident.items():
        if nik not in rec_niks:
            continue
        if progress:
            progress.tick()
        fl: list[str] = []
        if info.get("unmatched"):
            fl.append("Tanpa NIK dan tidak cocok dengan padanan nama/Master Data")
            emp_flags[nik] = fl
            for f in fl:
                check.append(["", info["nama"] or "(tanpa nama)", "", "", f, "Karyawan"])
            continue
        c = _central_info(central.get(nik))
        if c is None:
            fl.append("NIK tidak ditemukan di master karyawan pusat")
        else:
            info.update({k: v for k, v in c.items() if k != "nama" and k != "doj"})
            if c.get("nama"):
                info["nama"] = c["nama"]  # Master Data adalah rujukan nama
            if doj_from_master and not info["doj"] and c.get("doj"):
                info["doj"] = c["doj"]
        info["divisi"] = info["divisi"] or info["tipe"]
        missing = [lbl for lbl, key in (("nama", "nama"), ("DOJ", "doj"), ("divisi", "divisi")) if not info[key]]
        if missing:
            fl.append("Data belum lengkap: " + ", ".join(missing))
        if len(nik) != 16:
            fl.append("NIK bukan 16 digit")
        emp_flags[nik] = fl
        for f in fl:
            check.append([nik, info["nama"] or NOT_IN_MASTER, "", "", f, "Karyawan"])
    for r in records:
        for f in r.get("flags") or []:
            check.append([("" if r.get("unmatched") else r["nik"]), ident[r["nik"]]["nama"] or NOT_IN_MASTER,
                          r["date"], r.get("jam", ""), f, "; ".join(r["projects"])])

    periode_label = (f"{date_from} s/d {date_to}" if date_from or date_to else
                     ", ".join(f"{MONTH_NAMES[int(m[5:7]) - 1].upper()} {m[:4]}" for m in months))
    return {"records": records, "stats": dict(stats), "ident": ident, "emp_flags": emp_flags, "check": check,
            "projects": projects, "months": months, "date_from": date_from, "date_to": date_to,
            "gw_code": gw_code, "gw_name": gw_name, "periode": periode_label,
            "dibuat": generated_at.strftime("%d/%m/%Y %H:%M") + " WIB", "oleh": generated_by or "-",
            "has_lembur": any(r.get("lembur") not in (None, "") or r.get("jam_out") for r in records)}


# ----------------------------------------------------------------------------------------------------
# Renderer
# ----------------------------------------------------------------------------------------------------
class _Style:
    def __init__(self, gaya: dict[str, Any]):
        from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
        self.Font, self.PatternFill, self.Alignment = Font, PatternFill, Alignment
        self.font_name = str(gaya.get("font") or "Arial")
        self.size = gaya.get("ukuran") or 10
        self.base = Font(name=self.font_name, size=self.size)
        self.bold = Font(name=self.font_name, size=self.size, bold=True)
        self.head = Font(name=self.font_name, size=self.size, bold=True, color=_hex(gaya.get("warna_teks_header"), "FFFFFF"))
        self.header_fill = PatternFill("solid", fgColor=_hex(gaya.get("warna_header"), "176B52"))
        self.weekend = PatternFill("solid", fgColor=_hex(gaya.get("warna_akhir_pekan"), "2F8F6F"))
        self.total_fill_hex = _hex(gaya.get("warna_total"), "E7E6E6")
        self.code_fills = {str(k): PatternFill("solid", fgColor=_hex(v, "FFFFFF")) for k, v in (gaya.get("warna_kode") or {}).items()}
        comb = gaya.get("warna_gabungan")
        self.combo_fill = PatternFill("solid", fgColor=_hex(comb, "E2EFDA")) if comb else None
        thin = Side(style="thin", color=_hex(gaya.get("warna_garis"), "BFBFBF"))
        self.box = Border(left=thin, right=thin, top=thin, bottom=thin)
        self.center = Alignment(horizontal="center", vertical="center", wrap_text=True)
        self.left = Alignment(horizontal="left", vertical="center")

    def title(self, kind: str):
        if kind == "catatan":
            return self.Font(name=self.font_name, size=9, italic=True)
        if kind == "subjudul":
            return self.Font(name=self.font_name, size=11, bold=True)
        return self.Font(name=self.font_name, size=14, bold=True)

    def fill_for(self, txt: str, unsure: str):
        if txt in self.code_fills:
            return self.code_fills[txt]
        if unsure and unsure in txt and unsure in self.code_fills:
            return self.code_fills[unsure]
        if "/" in txt and self.combo_fill is not None:
            return self.combo_fill
        return None

    def header(self, cell):
        cell.font, cell.fill, cell.alignment, cell.border = self.head, self.header_fill, self.center, self.box


def _vars(data: dict, month: str | None = None, tipe_label: str = "") -> dict[str, str]:
    y, mo = (int(month[:4]), int(month[5:7])) if month else (0, 0)
    projects = []
    for p in data["projects"]:
        if (month is None or p["bulan"] == month) and p["nama"] not in projects:
            projects.append(p["nama"])
    return {"gw_kode": data["gw_code"], "gw_nama": data["gw_name"], "proyek": ", ".join(projects),
            "tipe": tipe_label, "TIPE": tipe_label.upper(),
            "bulan": MONTH_NAMES[mo - 1] if mo else "", "BULAN": MONTH_NAMES[mo - 1].upper() if mo else "",
            "tahun": str(y) if y else "", "ym": month or "", "periode": data["periode"],
            "dibuat": data["dibuat"], "oleh": data["oleh"]}


def fill_text(tpl: Any, v: dict[str, str]) -> str:
    return re.sub(r"\{([A-Za-z_]+)\}", lambda m: v.get(m.group(1), m.group(0)), str(tpl or ""))


def _sheet_name(wb, name: str) -> str:
    base = SHEET_NAME_BAD.sub("-", name).strip().strip("'")[:31] or "Sheet"
    out, n = base, 2
    existing = {s.casefold() for s in wb.sheetnames}
    while out.casefold() in existing:
        suf = f" ({n})"
        out, n = base[:31 - len(suf)] + suf, n + 1
    return out


LEMBUR_DEFAULT = {"selesai": {"A": "19:00", "B": "07:00"}, "minimal_menit": 60, "pembulatan": "jam_penuh"}


def lembur_hours(rec: dict, cfg: dict) -> float | None:
    """Jam lembur dari Jam Out (bukan tebakan): menit setelah jam selesai shift, dibulatkan ke bawah.
    None = tidak ada data Jam Out (sel dibiarkan kosong)."""
    if rec.get("lembur") not in (None, ""):
        try:
            return float(str(rec["lembur"]).replace(",", "."))
        except ValueError:
            return None
    out = _minutes(rec.get("jam_out"))
    if out is None:
        return None
    cfg = {**LEMBUR_DEFAULT, **(cfg or {})}
    end = _minutes((cfg.get("selesai") or {}).get(rec.get("code")))
    if end is None:
        return None
    diff = (out - end) % (24 * 60)
    if diff > 12 * 60:  # pulang sebelum jam selesai (bukan lembur)
        return 0.0
    if diff < int(cfg.get("minimal_menit") or 0):
        return 0.0
    step = 30 if cfg.get("pembulatan") == "setengah_jam" else 60
    return float((diff // step) * step) / 60


def _code_for(rec: dict, peta: dict) -> str | None:
    """Kode isi sel tanggal untuk satu catatan (None = tidak ditampilkan di sheet ini)."""
    jenis = peta.get("jenis") or "shift_ab"
    unsure = str(peta.get("kode_tidak_pasti") or "?")
    if jenis == "hadir":
        return str(peta.get("kode_hadir") or "H")
    if jenis == "status":  # SCM: status harian H/I/S/A apa adanya
        return str(rec.get("status") or rec["code"])
    if jenis == "rentang_jam":
        mins = _minutes(rec.get("jam"))
        if mins is None:
            return unsure
        for rg in peta.get("rentang") or []:
            a, b = _minutes(rg.get("dari")), _minutes(rg.get("sampai"))
            if a is None or b is None:
                continue
            if (a <= mins <= b) if a <= b else (mins >= a or mins <= b):
                return str(rg.get("kode") or "")
        return unsure
    # shift_ab: kode hasil collect_records; shift selain Pagi/Malam ada di sheet SHIFT LAIN
    if rec["code"] in ("A", "B"):
        return rec["code"]
    if rec["code"] == "?":
        return unsure
    return None


def _code_order(peta: dict) -> list[str]:
    jenis = peta.get("jenis") or "shift_ab"
    unsure = str(peta.get("kode_tidak_pasti") or "?")
    if jenis == "hadir":
        return [str(peta.get("kode_hadir") or "H")]
    if jenis == "status":
        return ["H"]  # yang dihitung hadir; I/S/A dihitung lewat kolom/rekap per kode
    if jenis == "rentang_jam":
        out = []
        for rg in peta.get("rentang") or []:
            k = str(rg.get("kode") or "")
            if k and k not in out:
                out.append(k)
        return out + [unsure]
    return ["A", "B", unsure]


def _months_for(data: dict) -> list[str]:
    return list(data["months"])


def _filter_records(recs: list[dict], data: dict, flt: dict) -> list[dict]:
    tipe = {TIPE_CODE.get(str(t).upper(), str(t).upper()) for t in (flt.get("tipe") or [])}
    div = {str(d).strip().upper() for d in (flt.get("divisi") or []) if str(d).strip()}
    proj = {str(p).strip().casefold() for p in (flt.get("proyek") or []) if str(p).strip()}
    out = []
    for r in recs:
        if tipe and r["tipe"] not in tipe:
            continue
        if div and str(data["ident"][r["nik"]].get("divisi") or "").upper() not in div:
            continue
        if proj and not any(p.casefold() in proj for p in r["projects"]):
            continue
        out.append(r)
    return out


def render(definition: dict[str, Any], data: dict[str, Any], *, mask: Callable[[str, Any], str] | None = None,
           progress: Any = None) -> tuple[bytes, dict]:
    """Bangun workbook dari definisi template + data yang sudah disiapkan."""
    from openpyxl import Workbook
    mask = mask or _default_mask
    defn = definition
    st = _Style(defn.get("gaya") or {})
    wb = Workbook()
    wb.remove(wb.active)
    ctx = {"matrix": [], "lembur": {}, "mask": mask, "defn": defn}
    periksa_on = defn.get("sheet_periksa", True) is not False
    pending_first: list[tuple[int, dict]] = []
    sheets = list(defn.get("sheets") or [])
    if periksa_on and not any(s.get("jenis") == "periksa" for s in sheets):
        sheets.append({"id": "periksa", "jenis": "periksa", "nama_sheet": "PERIKSA"})
    # sheet lembur dirender lebih dulu agar rekap "TOTAL LEMBUR" bisa merujuknya (urutan akhir tetap sesuai daftar)
    order = sorted(range(len(sheets)), key=lambda i: 0 if (sheets[i].get("kolom_tanggal") or {}).get("mode") == "lembur_jam" else 1)
    placed: dict[int, list[str]] = {}
    if progress:
        progress.stage(3, 4, "Menyusun sheet", items=len(sheets), unit="sheet")
    for i in order:
        sd = sheets[i]
        if progress:
            progress.tick()
            progress.message(str(sd.get("nama_sheet") or sd.get("jenis") or ""))
        jenis = sd.get("jenis")
        before = list(wb.sheetnames)
        if jenis == "matriks":
            _render_matrix(wb, st, sd, data, ctx)
        elif jenis == "shift_lain":
            _render_shift_lain(wb, st, sd, data)
        elif jenis == "rincian":
            _render_rincian(wb, st, sd, data)
        elif jenis == "periksa":
            if periksa_on:
                _render_periksa(wb, st, sd, data)
        elif jenis == "ringkasan":
            pending_first.append((i, sd))
            continue
        placed[i] = [s for s in wb.sheetnames if s not in before]
    # susun ulang sesuai urutan daftar template
    final: list[str] = []
    for i in range(len(sheets)):
        final += placed.get(i, [])
    wb._sheets = [wb[n] for n in final]
    if not ctx["matrix"] and not any(placed.get(i) for i in placed if sheets[i].get("jenis") in ("shift_lain",)):
        raise NoAttendanceData()
    for i, sd in pending_first:
        idx = sum(len(placed.get(j, [])) for j in range(i))
        _render_ringkasan(wb, st, sd, data, ctx, idx)
    if progress:
        progress.stage(4, 4, "Menyimpan file .xlsx")
    buf = BytesIO()
    wb.save(buf)
    recs = data["records"]
    out_stats = {"projects": len({(p["prefix"], p["bulan"]) for p in data["projects"] if p["bulan"] in data["months"]}),
                 "employees": len({r["nik"] for r in recs}), "records": len(recs),
                 "shift_a": sum(1 for r in recs if r["code"] == "A"), "shift_b": sum(1 for r in recs if r["code"] == "B"),
                 "unknown": sum(1 for r in recs if r["code"] == "?"),
                 "custom": sum(1 for r in recs if r["code"] not in ("A", "B", "?")), **data["stats"],
                 "sheets": len(wb.sheetnames), "sheet_names": list(wb.sheetnames),
                 "periksa": len({(c[0], c[1]) for c in data["check"]})}
    return buf.getvalue(), out_stats


def _render_matrix(wb, st: _Style, sd: dict, data: dict, ctx: dict) -> None:
    from openpyxl.styles import PatternFill
    from openpyxl.utils import get_column_letter as L
    kt = sd.get("kolom_tanggal") or {}
    mode = kt.get("mode") or "kode_shift"
    peta = kt.get("peta_kode") or {"jenis": "shift_ab"}
    if mode == "hadir" and (peta.get("jenis") or "shift_ab") == "shift_ab":
        peta = {**peta, "jenis": "hadir"}
    unsure = str(peta.get("kode_tidak_pasti") or "?")
    if mode == "lembur_jam" and not data.get("has_lembur"):
        return  # tidak ada sumber data lembur → sheet tidak dibuat (tidak mengarang data)
    recs_all = data["records"]
    if mode == "kode_shift" and (peta.get("jenis") or "shift_ab") == "shift_ab":
        base = [r for r in recs_all if r["code"] in ("A", "B", "?")]
    else:
        base = list(recs_all)
    base = _filter_records(base, data, sd.get("filter") or {})
    ulang = sd.get("ulang") or "bulan_tipe"
    if ulang == "bulan_tipe":
        tipe_order = [t for t in ("R", "P", "K") if any(r["tipe"] == t for r in base)] + \
            sorted({r["tipe"] for r in base} - {"R", "P", "K"})
        jobs = [(m, t) for m in _months_for(data) for t in tipe_order]
    else:
        tl = [TIPE_CODE.get(str(t).upper(), str(t).upper()) for t in ((sd.get("filter") or {}).get("tipe") or [])]
        jobs = [(m, tl[0] if len(tl) == 1 else None) for m in _months_for(data)]
    idents = [c for c in (sd.get("kolom_identitas") or []) if c.get("kunci") in IDENT_COLUMNS]
    summ = list(sd.get("kolom_ringkasan") or [])
    nilai = sd.get("kolom_nilai") or {}
    nilai_cols = []
    if nilai.get("aktif"):
        nilai_cols = [("nilai", str(nilai.get("judul_nilai") or "NILAI (BANTU)")),
                      ("hasil", str(nilai.get("judul_hasil") or "HASIL (BANTU)"))]
    infos = [c for c in (sd.get("kolom_info") or []) if c.get("kunci") in INFO_COLUMNS]
    rekap = sd.get("rekap_bawah") or {}
    codes_order = _code_order(peta)
    for month, tipe in jobs:
        mrecs = [r for r in base if r["date"].startswith(month) and (tipe is None or r["tipe"] == tipe)]
        if not mrecs and sd.get("lewati_jika_kosong", True):
            continue
        tlabel = TIPE_LABEL.get(tipe, tipe or "LAIN") if tipe else (" & ".join(TIPE_LABEL.get(TIPE_CODE.get(str(t).upper(), ""), str(t).upper())
                                                                                for t in ((sd.get("filter") or {}).get("tipe") or [])) or "SEMUA")
        y, mo = int(month[:4]), int(month[5:7])
        ndays = calendar.monthrange(y, mo)[1]
        n_d = 31 if str(kt.get("jumlah") or "31") == "31" else ndays
        v = _vars(data, month, tlabel)
        ws = wb.create_sheet(_sheet_name(wb, fill_text(sd.get("nama_sheet") or "{tipe} {ym}", v)))
        ws.sheet_view.showGridLines = False
        n_i = len(idents)
        c_d0 = n_i + 1                       # kolom tanggal pertama
        c_s0 = c_d0 + n_d                    # kolom ringkasan pertama
        c_v0 = c_s0 + len(summ)              # kolom nilai bantu
        c_f0 = c_v0 + len(nilai_cols)        # kolom info
        last_col = c_f0 + len(infos) - 1
        print_last = c_f0 - 1
        hr = int(sd.get("baris_header") or 5)
        merge_to = c_s0
        for li, line in enumerate((sd.get("judul") or [])[:3], start=1):
            if line.get("gabung"):
                ws.merge_cells(start_row=li, start_column=1, end_row=li, end_column=merge_to)
            cell = ws.cell(li, 1, fill_text(line.get("teks"), v))
            cell.font = st.title(line.get("gaya") or ("judul" if li == 1 else "catatan"))
            if (line.get("gaya") or ("judul" if li == 1 else "catatan")) == "judul":
                cell.alignment = st.left
        # header 3 baris
        for i, c in enumerate(idents, start=1):
            ws.merge_cells(start_row=hr, start_column=i, end_row=hr + 2, end_column=i)
            ws.cell(hr, i, str(c.get("judul") or IDENT_COLUMNS[c["kunci"]][0]))
        ws.merge_cells(start_row=hr, start_column=c_d0, end_row=hr, end_column=c_s0 - 1)
        ws.cell(hr, c_d0, fill_text(kt.get("judul") or "TANGGAL — {BULAN} {tahun}", v))
        heads = {}
        for j, s in enumerate(summ):
            heads[c_s0 + j] = str(s.get("judul") or s.get("kunci") or "").upper() or "TOTAL"
        for j, (_, h) in enumerate(nilai_cols):
            heads[c_v0 + j] = h
        for j, c in enumerate(infos):
            heads[c_f0 + j] = str(c.get("judul") or INFO_COLUMNS[c["kunci"]][0])
        for c, h in heads.items():
            ws.merge_cells(start_row=hr, start_column=c, end_row=hr + 2, end_column=c)
            ws.cell(hr, c, h)
        for d in range(1, n_d + 1):
            if d <= ndays:
                ws.cell(hr + 1, c_d0 + d - 1, d)
                ws.cell(hr + 2, c_d0 + d - 1, DAY_ABBR[date(y, mo, d).weekday()])
        for r_ in range(hr, hr + 3):
            for c in range(1, last_col + 1):
                cell = ws.cell(r_, c)
                st.header(cell)
                if c_d0 <= c < c_s0 and r_ > hr and c - c_d0 + 1 <= ndays and date(y, mo, c - c_d0 + 1).weekday() == 6:
                    cell.fill = st.weekend

        # isi
        by_nik: dict[str, dict] = {}
        proj_of: dict[str, list[str]] = {}
        for r in mrecs:
            by_nik.setdefault(r["nik"], {})
        for r in mrecs:
            d = int(r["date"][8:10])
            if mode == "lembur_jam":
                val = lembur_hours(r, kt.get("lembur") or {})
                if val is None:
                    continue
                by_nik[r["nik"]][d] = by_nik[r["nik"]].get(d, 0) + val
            elif mode == "jam_in_out":
                txt = str(r.get("jam") or "-") + ("–" + str(r.get("jam_out")) if r.get("jam_out") else "")
                by_nik[r["nik"]].setdefault(d, []).append(txt)
            else:
                code = _code_for(r, peta)
                if code:
                    by_nik[r["nik"]].setdefault(d, set()).add(code)
            for pn in r["projects"]:
                if pn not in proj_of.setdefault(r["nik"], []):
                    proj_of[r["nik"]].append(pn)
        ident = data["ident"]
        order = sorted(by_nik, key=lambda n: ((ident[n]["nama"] or "~").casefold(), n))
        top = sd.get("baris_total_atas") or {}
        row = hr + 3
        first = row
        sumcol = {}  # kunci → huruf kolom ringkasan
        for j, s in enumerate(summ):
            key = s.get("kunci") + (":" + str(s.get("kode")) if s.get("kunci") == "hitung_kode" else "")
            sumcol.setdefault(key, L(c_s0 + j))
        dl0, dl1 = L(c_d0), L(c_s0 - 1)
        nik_i = next((i for i, c in enumerate(idents, start=1) if c["kunci"] == "NIK"), None)
        ctx["_nikcol"] = L(nik_i) if nik_i else None
        for no, nik in enumerate(order, start=1):
            info = ident[nik]
            for i, c in enumerate(idents, start=1):
                _, _, _, src, sens = IDENT_COLUMNS[c["kunci"]]
                cell = ws.cell(row, i)
                if src == "no":
                    cell.value = no
                elif src == "nik":
                    cell.value = "" if info.get("unmatched") else nik
                    cell.number_format = "@"
                elif src == "nama":
                    cell.value = info["nama"] or NOT_IN_MASTER
                elif src == "doj":
                    doj = _parse_date(info["doj"])
                    cell.value = doj if doj else (info["doj"] or "")
                    if doj:
                        cell.number_format = "DD/MM/YYYY"
                elif src == "divisi":
                    cell.value = info["divisi"] or tlabel
                elif src == "tipe_label":
                    cell.value = tlabel
                else:
                    val = info.get(src) or ""
                    cell.value = ctx["mask"](src, val) if sens else val
                    if src in ("no_rekening", "no_hp"):
                        cell.number_format = "@"
            for d, codes in by_nik[nik].items():
                if d > n_d:
                    continue
                if mode == "lembur_jam":
                    if not codes:
                        continue
                    cell = ws.cell(row, c_d0 + d - 1, round(codes, 2))
                elif mode == "jam_in_out":
                    cell = ws.cell(row, c_d0 + d - 1, " / ".join(codes))
                else:
                    txt = "/".join(sorted(codes, key=lambda x: (codes_order.index(x) if x in codes_order else 99, x)))
                    cell = ws.cell(row, c_d0 + d - 1, txt)
                    fill = st.fill_for(txt, unsure)
                    if fill is not None:
                        cell.fill = fill
            rng = f"{dl0}{row}:{dl1}{row}"
            for j, s in enumerate(summ):
                ws.cell(row, c_s0 + j, _summary_formula(s, rng, mode, codes_order, unsure, ctx, month, row, sd))
            if nilai_cols:
                tot = sumcol.get("total_hadir")
                tarif = float(nilai.get("tarif_per_hari") or 0)
                pot = float(nilai.get("potongan") or 0)
                ws.cell(row, c_v0, f"={tot}{row}*{_num(tarif)}" if tot else 0)
                ws.cell(row, c_v0 + 1, f"={L(c_v0)}{row}-{_num(pot)}")
                ws.cell(row, c_v0).number_format = ws.cell(row, c_v0 + 1).number_format = "#,##0"
            for j, c in enumerate(infos):
                k = c["kunci"]
                val = ("; ".join(proj_of.get(nik, [])) if k == "asal_proyek" else
                       "; ".join(data["emp_flags"].get(nik, [])) if k == "catatan" else info.get("nama_absen", ""))
                ws.cell(row, c_f0 + j, val)
            for c in range(1, last_col + 1):
                cell = ws.cell(row, c)
                cell.font = st.bold if c_s0 <= c < c_v0 else st.base
                cell.border = st.box
                left = (c <= n_i and IDENT_COLUMNS[idents[c - 1]["kunci"]][2]) or c >= c_f0
                cell.alignment = st.left if left else st.center
            cat_idx = next((j for j, c in enumerate(infos) if c["kunci"] == "catatan"), None)
            if data["emp_flags"].get(nik) and cat_idx is not None:
                cell = ws.cell(row, c_f0 + cat_idx)
                cell.fill = st.code_fills.get(unsure) or st.code_fills.get("?") or PatternFill("solid", fgColor="F8CBAD")
            row += 1
        last = max(first, row - 1) if order else first - 1
        reg = {"title": ws.title, "first": first, "last": last, "c_d0": c_d0, "n_d": n_d, "sumcol": sumcol,
               "month": month, "id": sd.get("id"), "mode": mode, "nikcol": ctx["_nikcol"]}
        if mode == "lembur_jam":
            ctx["lembur"][(sd.get("id"), month)] = reg
            ctx["lembur"].setdefault(("*", month), reg)
        else:
            ctx["matrix"].append(reg)
        # rekap bawah
        rekap_rows: list[tuple[str, Callable[[int, str], Any], Callable[[int, str], Any]]] = []
        tpt = rekap.get("total_per_tanggal") or {}
        if tpt.get("aktif"):
            fn = (lambda d, col: f"=SUM({col}{first}:{col}{last})") if mode == "lembur_jam" else \
                 (lambda d, col: f'=SUMPRODUCT(--(LEN({col}{first}:{col}{last})>0))')
            rekap_rows.append((str(tpt.get("label") or "TOTAL KEHADIRAN PER TANGGAL"), fn, lambda c, col: f"=SUM({col}{first}:{col}{last})"))
        for pk in rekap.get("per_kode") or []:
            code = str(pk.get("kode") or "")
            if not code:
                continue
            rekap_rows.append((str(pk.get("label") or code),
                               (lambda code: lambda d, col: f'=COUNTIF({col}{first}:{col}{last},"{_crit(code)}")')(code), None))
        tl_ = rekap.get("total_lembur") or {}
        if tl_.get("aktif"):
            src = ctx["lembur"].get((tl_.get("sheet") or "*", month))
            if src:
                def lem(d, col, src=src):
                    if d > src["n_d"]:
                        return None
                    from openpyxl.utils import get_column_letter as LL
                    sc = LL(src["c_d0"] + d - 1)
                    t = src["title"].replace("'", "''")
                    return f"=SUM('{t}'!{sc}{src['first']}:{sc}{src['last']})"
                rekap_rows.append((str(tl_.get("label") or "TOTAL LEMBUR"), lem, None))
        if last < first:
            rekap_rows = []
        for label, per_date, per_sum in rekap_rows:
            ws.merge_cells(start_row=row, start_column=1, end_row=row, end_column=n_i)
            ws.cell(row, 1, label)
            for d in range(1, ndays + 1):
                if d > n_d:
                    break
                val = per_date(d, L(c_d0 + d - 1))
                if val is not None:
                    ws.cell(row, c_d0 + d - 1, val)
            if per_sum:
                for c in range(c_s0, c_f0):
                    ws.cell(row, c, per_sum(c, L(c)))
            for c in range(1, last_col + 1):
                cell = ws.cell(row, c)
                cell.font, cell.border = st.bold, st.box
                cell.fill = PatternFill("solid", fgColor=st.total_fill_hex)
                cell.alignment = st.center
            row += 1
        end_row = row - 1
        if rekap.get("keterangan"):
            ws.cell(end_row + 2, 1, fill_text(rekap["keterangan"], v)).font = st.title("catatan")
            end_row += 2
        if top.get("aktif") and "total_hadir" in sumcol and last >= first:
            tr = hr - 1
            if tr >= 1:
                col = sumcol["total_hadir"]
                if not ws.cell(tr, 1).value:
                    ws.cell(tr, 1, str(top.get("label") or "TOTAL")).font = st.bold
                j_tot = next(j for j, s in enumerate(summ) if s.get("kunci") == "total_hadir")
                cell = ws.cell(tr, c_s0 + j_tot, f"=SUM({col}{first}:{col}{last})")
                cell.font, cell.alignment, cell.border = st.bold, st.center, st.box
        widths = {}
        for i, c in enumerate(idents, start=1):
            widths[i] = c.get("lebar") or IDENT_COLUMNS[c["kunci"]][1]
        for j, s in enumerate(summ):
            widths[c_s0 + j] = s.get("lebar") or 11
        for j in range(len(nilai_cols)):
            widths[c_v0 + j] = 14
        for j, c in enumerate(infos):
            widths[c_f0 + j] = c.get("lebar") or INFO_COLUMNS[c["kunci"]][1]
        dw = kt.get("lebar") or 4.2
        for c in range(1, last_col + 1):
            ws.column_dimensions[L(c)].width = widths.get(c, dw)
        g = ctx["defn"].get("gaya") or {}
        ws.row_dimensions[hr].height = g.get("tinggi_header") or 22
        if g.get("freeze", True):
            ws.freeze_panes = f"{L(c_d0)}{hr + 3}"
        _print_setup(ws, g, title_rows=f"{hr}:{hr + 2}", area=f"A1:{L(print_last)}{end_row}")


def _num(x: float) -> str:
    return str(int(x)) if float(x).is_integer() else str(x)


def _q(s: str) -> str:
    return str(s).replace('"', '""')


def _crit(code: str) -> str:
    """Kriteria COUNTIF untuk kode persis: ~ * ? di-escape agar tidak menjadi wildcard."""
    return _q(re.sub(r"([~*?])", r"~\1", str(code)))


def _summary_formula(s: dict, rng: str, mode: str, codes: list[str], unsure: str, ctx: dict, month: str, row: int, sd: dict) -> str:
    k = s.get("kunci")
    if k == "total_hadir":
        if mode == "lembur_jam":
            return f"=SUM({rng})"
        if (s.get("rumus") or "hari_unik") == "hari_unik":
            return f"=SUMPRODUCT(--(LEN({rng})>0))"
        parts = [f'COUNTIF({rng},"{_crit(c)}")' for c in codes]
        bobot = s.get("bobot_gabungan")
        bobot = 1 if bobot in (None, "") else int(bobot)
        if bobot and len(codes) > 1:
            parts.append(f'COUNTIF({rng},"*/*")' + (f"*{bobot}" if bobot != 1 else ""))
        return "=" + "+".join(parts)
    if k == "hitung_kode":
        code = _crit(str(s.get("kode") or ""))
        return f'=COUNTIF({rng},"*{code}*")' if (s.get("cocok") or "persis") == "mengandung" else f'=COUNTIF({rng},"{code}")'
    if k == "total_lembur":
        if mode == "lembur_jam":
            return f"=SUM({rng})"
        src = ctx["lembur"].get((s.get("sheet") or "*", month))
        my_nik = ctx.get("_nikcol")
        if not src or not src.get("nikcol") or not my_nik or "total_hadir" not in src["sumcol"]:
            return ""
        t = src["title"].replace("'", "''")
        f, l = src["first"], src["last"]
        return (f"=SUMIF('{t}'!${src['nikcol']}${f}:${src['nikcol']}${l},${my_nik}{row},"
                f"'{t}'!${src['sumcol']['total_hadir']}${f}:${src['sumcol']['total_hadir']}${l})")
    return ""


def _print_setup(ws, g: dict, title_rows: str | None = None, area: str | None = None) -> None:
    c = g.get("cetak") or {}
    ws.page_setup.orientation = "portrait" if c.get("orientasi") == "portrait" else "landscape"
    ws.page_setup.paperSize = int(c.get("kertas") or 9)
    if c.get("muat_lebar", True):
        ws.page_setup.fitToWidth = 1
        ws.page_setup.fitToHeight = 0
        ws.sheet_properties.pageSetUpPr.fitToPage = True
    if title_rows:
        ws.print_title_rows = title_rows
    if area:
        ws.print_area = area
    m = c.get("margin_samping")
    if m is not None:
        ws.page_margins.left = ws.page_margins.right = float(m)
    if c.get("nomor_halaman", True):
        ws.oddFooter.center.text = "Halaman &P dari &N"


def _render_shift_lain(wb, st: _Style, sd: dict, data: dict) -> None:
    custom = [r for r in data["records"] if r["code"] not in ("A", "B", "?")]
    if not custom:
        return
    ident = data["ident"]
    ws = wb.create_sheet(_sheet_name(wb, sd.get("nama_sheet") or "SHIFT LAIN"))
    ws.append([f"SHIFT SELAIN PAGI/MALAM — {data['gw_name']} — {data['periode']}"])
    ws["A1"].font = st.Font(name=st.font_name, size=12, bold=True)
    ws.append(["Jam keluar tidak disimpan oleh modul absensi sehingga ditampilkan '-'."])
    ws["A2"].font = st.title("catatan")
    ws.append([])
    hdr = ["NO", "NIK", "NAMA", "SHIFT", "TANGGAL", "JAM MASUK", "JAM KELUAR", "STATUS", "ASAL PROYEK"]
    ws.append(hdr)
    for c in range(1, len(hdr) + 1):
        st.header(ws.cell(4, c))
    for i, r in enumerate(sorted(custom, key=lambda r: (r["shift_name"], r["date"], r["nik"])), start=1):
        ws.append([i, "" if r.get("unmatched") else r["nik"], ident[r["nik"]]["nama"] or NOT_IN_MASTER, r["shift_name"], r["date"],
                   r["jam"], r.get("jam_out") or "-", "Hadir", "; ".join(r["projects"])])
        for c in range(1, 10):
            ws.cell(4 + i, c).font, ws.cell(4 + i, c).border = st.base, st.box
        ws.cell(4 + i, 2).number_format = "@"
    n = len(custom)
    ws.cell(5 + n, 1, "TOTAL KEHADIRAN")
    ws.cell(5 + n, 8, f"=COUNTA(H5:H{4 + n})")
    for c in (1, 8):
        ws.cell(5 + n, c).font = st.bold
    for c, w in zip("ABCDEFGHI", (5, 19, 32, 14, 12, 11, 11, 10, 40)):
        ws.column_dimensions[c].width = w
    ws.freeze_panes = "A5"


def _render_rincian(wb, st: _Style, sd: dict, data: dict) -> None:
    ident = data["ident"]
    ws = wb.create_sheet(_sheet_name(wb, sd.get("nama_sheet") or "RINCIAN"))
    hdr = ["NIK", "NAMA", "TANGGAL", "KODE", "SHIFT", "JAM MASUK", "CARA PENENTUAN SHIFT", "TIPE", "ASAL PROYEK", "CATATAN"]
    ws.append(hdr)
    for c in range(1, len(hdr) + 1):
        st.header(ws.cell(1, c))
    for r in sorted(data["records"], key=lambda r: ((ident[r["nik"]]["nama"] or "~").casefold(), r["nik"], r["date"], r["code"])):
        ws.append(["" if r.get("unmatched") else r["nik"], ident[r["nik"]]["nama"] or NOT_IN_MASTER, r["date"], r["code"], r["shift_name"],
                   r["jam"] or "-", r["basis"], TIPE_LABEL.get(r["tipe"], r["tipe"]), "; ".join(r["projects"]), "; ".join(r["flags"])])
        for c in range(1, 11):
            ws.cell(ws.max_row, c).font, ws.cell(ws.max_row, c).border = st.base, st.box
        ws.cell(ws.max_row, 1).number_format = "@"
    ws.freeze_panes = "A2"
    ws.auto_filter.ref = f"A1:J{max(2, ws.max_row)}"
    for c, w in zip("ABCDEFGHIJ", (19, 32, 12, 7, 18, 11, 22, 10, 36, 50)):
        ws.column_dimensions[c].width = w


def _render_periksa(wb, st: _Style, sd: dict, data: dict) -> None:
    ws = wb.create_sheet(_sheet_name(wb, sd.get("nama_sheet") or "PERIKSA"))
    hdr = ["NIK", "NAMA", "TANGGAL", "JAM MASUK", "MASALAH", "PROYEK / KETERANGAN"]
    ws.append(hdr)
    for c in range(1, len(hdr) + 1):
        st.header(ws.cell(1, c))
    if data["check"]:
        for row_ in data["check"]:
            ws.append(row_)
            for c in range(1, 7):
                ws.cell(ws.max_row, c).font, ws.cell(ws.max_row, c).border = st.base, st.box
            ws.cell(ws.max_row, 1).number_format = "@"
    else:
        ws.append(["Tidak ada data yang perlu diperiksa."])
    ws.freeze_panes = "A2"
    for c, w in zip("ABCDEF", (19, 32, 12, 11, 58, 40)):
        ws.column_dimensions[c].width = w


def _render_ringkasan(wb, st: _Style, sd: dict, data: dict, ctx: dict, index: int) -> None:
    records = data["records"]
    matrix_recs = [r for r in records if r["code"] in ("A", "B", "?")]
    custom = [r for r in records if r["code"] not in ("A", "B", "?")]
    ws = wb.create_sheet(_sheet_name(wb, sd.get("nama_sheet") or "RINGKASAN"), index)
    ws.sheet_view.showGridLines = False
    v = _vars(data)
    title = ((sd.get("judul") or [{}])[0] or {}).get("teks") or "REKAP ABSENSI SELURUH PROYEK — {gw_nama}"
    ws["A1"] = fill_text(title, v)
    ws["A1"].font = st.title("judul")
    for i, t in enumerate([f"Periode: {data['periode']}", f"Dibuat: {data['dibuat']} oleh {data['oleh']}",
                           f"Aturan kode: A = Pagi, B = Malam. Prioritas: (1) konfigurasi shift proyek, "
                           f"(2) jam masuk {SHIFT_A_FROM}–15:59 → A, di luar itu → B, (3) tidak diketahui → '?' (tidak ditebak). "
                           f"Data asli tidak diubah."], start=2):
        ws.cell(i, 1, t).font = st.Font(name=st.font_name, size=10, italic=(i == 4))
    r0 = 6
    for c, h in enumerate(["PROYEK", "SITE / SHIFT", "PERIODE", "SHIFT TERKONFIGURASI", "KARYAWAN BERABSEN", "CATATAN ABSENSI"], start=1):
        st.header(ws.cell(r0, c, h))
    row = r0 + 1
    seen_p = set()
    for p in data["projects"]:
        if p["bulan"] not in data["months"] or (p["prefix"], p["bulan"]) in seen_p:
            continue
        seen_p.add((p["prefix"], p["bulan"]))
        cfg = p.get("_cfg")
        niks = {r["nik"] for r in records if p["nama"] in r["projects"]}
        n_rec = sum(1 for r in records if p["nama"] in r["projects"])
        vals = [p["nama"], p.get("site") or "(tanpa site)", p["bulan"],
                (f"{cfg[1]} → {cfg[0] if cfg[0] in ('A', 'B') else 'detail'}" if cfg else "Tidak ada (pakai jam masuk)"),
                len(niks), n_rec]
        for c, val in enumerate(vals, start=1):
            cell = ws.cell(row, c, val)
            cell.font, cell.border = st.base, st.box
            cell.alignment = st.left if c <= 4 else st.center
        row += 1
    row += 1
    ws.cell(row, 1, "TOTAL").font = st.bold
    row += 1

    def refs(key: str) -> str:
        out = []
        for m in ctx["matrix"]:
            col = m["sumcol"].get(key)
            if col and m["last"] >= m["first"]:
                t = m["title"].replace("'", "''")
                out.append(f"SUM('{t}'!{col}{m['first']}:{col}{m['last']})")
        return "+".join(out) or "0"
    tipe_order = [t for t in ("R", "P", "K") if any(r["tipe"] == t for r in matrix_recs)] + \
        sorted({r["tipe"] for r in matrix_recs} - {"R", "P", "K"})
    both = sum(1 for k in {(r["nik"], r["date"]) for r in matrix_recs}
               if {r["code"] for r in matrix_recs if (r["nik"], r["date"]) == k} >= {"A", "B"})
    items = [(f"Catatan hadir {TIPE_LABEL.get(t, t)} (hari-shift unik)", sum(1 for r in matrix_recs if r["tipe"] == t)) for t in tipe_order]
    items += [("Karyawan unik berabsen", len({r["nik"] for r in records})),
              ("Total hari hadir semua sheet (REGULER + PHL; orang yang sama di dua sheet dihitung di tiap sheet)", f"={refs('total_hadir')}"),
              ("Total shift A (Pagi) — hari yang memuat A", f"={refs('hitung_kode:A')}"),
              ("Total shift B (Malam) — hari yang memuat B", f"={refs('hitung_kode:B')}"),
              ("Hari dengan A/B (dua shift)", both),
              ("Hadir di shift selain Pagi/Malam (sheet SHIFT LAIN)", len(custom)),
              ("Catatan dengan shift '?' (perlu diperiksa)", sum(1 for r in records if r["code"] == "?")),
              ("Catatan dikecualikan (status override petugas)", data["stats"].get("excluded_override", 0)),
              ("Catatan duplikat yang digabung (NIK sama di banyak proyek)", data["stats"].get("duplicates_merged", 0))]
    for lbl, val in items:
        ws.cell(row, 1, lbl).font = st.base
        cell = ws.cell(row, 5, val)
        cell.font, cell.alignment = st.bold, st.center
        for c in range(1, 6):
            ws.cell(row, c).border = st.box
        row += 1
    for c, w in zip("ABCDEF", (46, 20, 12, 34, 18, 18)):
        ws.column_dimensions[c].width = w
    g = ctx["defn"].get("gaya") or {}
    c = g.get("cetak") or {}
    ws.page_setup.orientation = "portrait" if c.get("orientasi") == "portrait" else "landscape"
    ws.page_setup.paperSize = int(c.get("kertas") or 9)
    if c.get("muat_lebar", True):
        ws.page_setup.fitToWidth = 1
        ws.page_setup.fitToHeight = 0
        ws.sheet_properties.pageSetUpPr.fitToPage = True
