"""V59 — Skema definisi template ekspor (Bagian B.4) + validasi.

`validate_definition(defn)` mengembalikan salinan yang sudah dinormalkan (nilai bawaan terisi) atau
melempar TemplateInvalid berisi daftar pesan berbahasa Indonesia. Template rusak tidak pernah disimpan.
"""
from __future__ import annotations

import copy
import json
import re
from typing import Any

from app.domains.export_templates.render import DATE_MODES, IDENT_COLUMNS, INFO_COLUMNS

SCHEMA_VERSION = 1
MAX_JSON_BYTES = 64 * 1024
SHEET_KINDS = ("matriks", "ringkasan", "shift_lain", "rincian", "periksa")
VARIABLES = ("gw_kode", "gw_nama", "proyek", "tipe", "TIPE", "bulan", "BULAN", "tahun", "ym", "periode", "dibuat", "oleh")
TIPE_ALLOWED = ("REGULER", "PHL", "KERNET")
SHEET_KIND_LABEL = {"matriks": "Tabel absensi", "ringkasan": "Ringkasan", "shift_lain": "Shift lain", "rincian": "Rincian",
                    "periksa": "Periksa"}
MODE_LABEL = {"kode_shift": "Kode shift", "hadir": "Hadir (satu kode)", "rentang_jam": "Shift bernama (rentang jam masuk)",
              "jam_in_out": "Jam masuk–keluar", "lembur_jam": "Jam lembur"}
PAPER = {9: "A4", 8: "A3", 5: "Legal", 1: "Letter"}
FONTS = ("Arial", "Calibri", "Tahoma", "Verdana", "Times New Roman", "Cambria")


class TemplateInvalid(ValueError):
    def __init__(self, errors: list[str]):
        self.errors = errors
        super().__init__("Template tidak valid: " + "; ".join(errors[:8]) + (f" (+{len(errors) - 8} lainnya)" if len(errors) > 8 else ""))


DEFAULT_GAYA = {"font": "Arial", "ukuran": 10, "warna_header": "176B52", "warna_teks_header": "FFFFFF",
                "warna_akhir_pekan": "2F8F6F", "warna_total": "E7E6E6", "warna_garis": "BFBFBF",
                "warna_kode": {"A": "FFF2CC", "B": "DDEBF7", "A/B": "E2EFDA", "?": "F8CBAD"}, "warna_gabungan": "E2EFDA",
                "freeze": True, "tinggi_header": 22,
                "cetak": {"orientasi": "landscape", "kertas": 9, "muat_lebar": True, "margin_samping": 0.3, "nomor_halaman": True}}

DEFAULT_MATRIX = {"jenis": "matriks", "nama_sheet": "{tipe} {ym}", "ulang": "bulan_tipe",
                  "filter": {"tipe": [], "divisi": [], "proyek": []},
                  "judul": [{"teks": "ABSENSI KARYAWAN {tipe} {gw_nama} {BULAN} {tahun}", "gaya": "judul", "gabung": True}],
                  "baris_total_atas": {"aktif": False, "label": "TOTAL"},
                  "kolom_identitas": [{"kunci": "NO"}, {"kunci": "NIK"}, {"kunci": "NAMA"}, {"kunci": "DOJ"}, {"kunci": "DIVISI"}],
                  "kolom_tanggal": {"mode": "kode_shift", "jumlah": "bulan", "lebar": 4.2, "judul": "TANGGAL — {BULAN} {tahun}",
                                    "peta_kode": {"jenis": "shift_ab", "kode_tidak_pasti": "?"}},
                  "kolom_ringkasan": [{"kunci": "total_hadir", "judul": "TOTAL HADIR", "lebar": 11, "rumus": "kode", "bobot_gabungan": 1}],
                  "kolom_nilai": {"aktif": False},
                  "kolom_info": [],
                  "rekap_bawah": {"total_per_tanggal": {"aktif": True, "label": "TOTAL KEHADIRAN PER TANGGAL"}, "per_kode": [],
                                  "total_lembur": {"aktif": False}, "keterangan": ""},
                  "lewati_jika_kosong": True}


def _deep_defaults(val: Any, default: Any) -> Any:
    if isinstance(default, dict):
        out = dict(val) if isinstance(val, dict) else {}
        for k, dv in default.items():
            out[k] = _deep_defaults(out.get(k), dv) if k in out else copy.deepcopy(dv)
        return out
    return default if val is None else val


class _V:
    def __init__(self):
        self.errors: list[str] = []

    def err(self, where: str, msg: str) -> None:
        self.errors.append(f"{where}: {msg}" if where else msg)

    def text(self, where: str, v: Any, maxlen: int, required: bool = False, allow_vars: bool = True) -> str:
        if v is None:
            v = ""
        if not isinstance(v, str):
            self.err(where, "harus berupa teks")
            return ""
        s = v.strip()
        if required and not s:
            self.err(where, "wajib diisi")
        if len(s) > maxlen:
            self.err(where, f"maksimal {maxlen} karakter")
        if s[:1] in ("=", "+", "@") or (s[:1] == "-" and len(s) > 1 and not s[1:2].isdigit()):
            self.err(where, "tidak boleh diawali =, +, - atau @ (dicegah agar tidak menjadi rumus)")
        for var in re.findall(r"\{([^{}]*)\}", s):
            if not allow_vars or var not in VARIABLES:
                self.err(where, f"variabel {{{var}}} tidak dikenal. Pilihan: " + ", ".join("{" + x + "}" for x in VARIABLES))
        return s

    def number(self, where: str, v: Any, lo: float, hi: float, integer: bool = False) -> float:
        if isinstance(v, bool) or not isinstance(v, (int, float)):
            self.err(where, "harus berupa angka")
            return lo
        if integer and int(v) != v:
            self.err(where, "harus bilangan bulat")
        if v < lo or v > hi:
            self.err(where, f"harus antara {lo:g} dan {hi:g}")
        return int(v) if integer else v

    def boolean(self, where: str, v: Any) -> bool:
        if not isinstance(v, bool):
            self.err(where, "harus ya/tidak (true/false)")
            return False
        return v

    def choice(self, where: str, v: Any, options: tuple | list | dict) -> Any:
        if v not in options:
            self.err(where, "pilihan tidak dikenal (" + ", ".join(str(o) for o in options) + ")")
        return v

    def color(self, where: str, v: Any) -> str:
        s = str(v or "").strip().lstrip("#").upper()
        if not re.fullmatch(r"[0-9A-F]{6}", s):
            self.err(where, "warna harus kode hex 6 digit, mis. 176B52")
        return s

    def code(self, where: str, v: Any, maxlen: int = 5) -> str:
        s = str(v if v is not None else "").strip()
        if not isinstance(v, str) or not s:
            self.err(where, "kode wajib diisi")
        elif len(s) > maxlen or "/" in s or "*" in s or '"' in s or s[0] in "=+-@":
            self.err(where, f"kode maksimal {maxlen} karakter dan tidak boleh memuat / * \" atau diawali = + - @")
        return s


def _clock(v: _V, where: str, s: Any) -> None:
    if not isinstance(s, str) or not re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", s.strip()):
        v.err(where, "jam harus format JJ:MM (00:00–23:59)")


def validate_definition(defn: Any) -> dict[str, Any]:
    v = _V()
    if not isinstance(defn, dict):
        raise TemplateInvalid(["Definisi template harus berupa objek JSON"])
    try:
        size = len(json.dumps(defn, ensure_ascii=False).encode("utf-8"))
    except (TypeError, ValueError):
        raise TemplateInvalid(["Definisi template memuat nilai yang tidak bisa disimpan sebagai JSON"])
    if size > MAX_JSON_BYTES:
        raise TemplateInvalid([f"Definisi template terlalu besar ({size // 1024} KB, maksimal {MAX_JSON_BYTES // 1024} KB)"])
    unknown_top = set(defn) - {"skema", "keterangan", "pencocokan", "sheet_periksa", "gaya", "sheets"}
    if unknown_top:
        v.err("", "bagian tidak dikenal: " + ", ".join(sorted(unknown_top)))
    out: dict[str, Any] = {"skema": SCHEMA_VERSION}
    if defn.get("skema", SCHEMA_VERSION) != SCHEMA_VERSION:
        v.err("skema", f"versi skema harus {SCHEMA_VERSION}")
    out["keterangan"] = v.text("Keterangan", defn.get("keterangan", ""), 300, allow_vars=False)
    pc = defn.get("pencocokan") or {}
    if not isinstance(pc, dict):
        v.err("Pencocokan", "harus berupa objek")
        pc = {}
    out["pencocokan"] = {"padanan_nama": v.boolean("Pencocokan › padanan nama", pc.get("padanan_nama", False)),
                         "doj_dari_master_data": v.boolean("Pencocokan › DOJ dari Master Data", pc.get("doj_dari_master_data", True))}
    out["sheet_periksa"] = v.boolean("Sheet PERIKSA", defn.get("sheet_periksa", True))
    out["gaya"] = _gaya(v, defn.get("gaya"))
    sheets = defn.get("sheets")
    if not isinstance(sheets, list) or not sheets:
        v.err("Sheet", "minimal satu sheet")
        sheets = []
    if len(sheets) > 20:
        v.err("Sheet", "maksimal 20 sheet")
    ids: set[str] = set()
    norm_sheets = []
    for i, sd in enumerate(sheets[:20], start=1):
        w = f"Sheet {i}"
        if not isinstance(sd, dict):
            v.err(w, "harus berupa objek")
            continue
        jenis = v.choice(f"{w} › jenis", sd.get("jenis"), SHEET_KINDS)
        sid = str(sd.get("id") or f"s{i}")
        if not re.fullmatch(r"[a-z0-9_]{1,30}", sid):
            v.err(f"{w} › id", "hanya huruf kecil, angka, garis bawah (maks 30)")
        if sid in ids:
            v.err(f"{w} › id", f"id '{sid}' dipakai lebih dari sekali")
        ids.add(sid)
        if jenis == "matriks":
            norm_sheets.append(_matrix(v, w, sd, sid))
        elif jenis in SHEET_KINDS:
            ns = {"id": sid, "jenis": jenis,
                  "nama_sheet": v.text(f"{w} › nama sheet", sd.get("nama_sheet") or jenis.upper(), 60, required=True)}
            _sheet_name_chars(v, f"{w} › nama sheet", ns["nama_sheet"])
            if jenis == "ringkasan" and sd.get("judul"):
                j = sd["judul"][0] if isinstance(sd["judul"], list) and sd["judul"] else {}
                ns["judul"] = [{"teks": v.text(f"{w} › judul", (j or {}).get("teks"), 200)}]
            norm_sheets.append(ns)
    if not any(s.get("jenis") == "matriks" for s in norm_sheets):
        v.err("Sheet", "minimal satu sheet berjenis Tabel absensi (matriks)")
    lembur_ids = {s["id"] for s in norm_sheets if s.get("jenis") == "matriks" and s["kolom_tanggal"]["mode"] == "lembur_jam"}
    for s in norm_sheets:
        if s.get("jenis") != "matriks":
            continue
        tl = s["rekap_bawah"]["total_lembur"]
        if tl.get("aktif") and tl.get("sheet") and tl["sheet"] not in lembur_ids:
            v.err(f"Sheet '{s['nama_sheet']}' › rekap total lembur", f"merujuk sheet '{tl['sheet']}' yang bukan sheet lembur di template ini")
        for item in s["kolom_ringkasan"]:
            if item["kunci"] == "total_lembur" and item.get("sheet") and item["sheet"] not in lembur_ids:
                v.err(f"Sheet '{s['nama_sheet']}' › total lembur", f"merujuk sheet '{item['sheet']}' yang bukan sheet lembur")
    out["sheets"] = norm_sheets
    if v.errors:
        raise TemplateInvalid(v.errors)
    return out


def _sheet_name_chars(v: _V, where: str, name: str) -> None:
    plain = re.sub(r"\{[A-Za-z_]+\}", "", name)
    if re.search(r"[\[\]:*?/\\]", plain):
        v.err(where, "tidak boleh memuat karakter [ ] : * ? / \\")


def _gaya(v: _V, g: Any) -> dict[str, Any]:
    if g is not None and not isinstance(g, dict):
        v.err("Gaya", "harus berupa objek")
        g = {}
    g = _deep_defaults(g or {}, DEFAULT_GAYA)
    if g.get("warna_kode") is not None and not isinstance(g["warna_kode"], dict):
        v.err("Gaya › warna kode", "harus berupa daftar kode → warna")
        g["warna_kode"] = {}
    out = {"font": v.choice("Gaya › font", g["font"], FONTS),
           "ukuran": v.number("Gaya › ukuran huruf", g["ukuran"], 6, 20, integer=True)}
    for k in ("warna_header", "warna_teks_header", "warna_akhir_pekan", "warna_total", "warna_garis"):
        out[k] = v.color(f"Gaya › {k.replace('_', ' ')}", g[k])
    out["warna_gabungan"] = v.color("Gaya › warna gabungan", g["warna_gabungan"]) if g.get("warna_gabungan") else ""
    wk = g.get("warna_kode") or {}
    if len(wk) > 30:
        v.err("Gaya › warna kode", "maksimal 30 kode")
    out["warna_kode"] = {}
    for k, c in list(wk.items())[:30]:
        if not isinstance(k, str) or not k.strip() or len(k) > 11:
            v.err("Gaya › warna kode", f"kode '{k}' tidak valid")
            continue
        out["warna_kode"][k.strip()] = v.color(f"Gaya › warna kode {k}", c)
    out["freeze"] = v.boolean("Gaya › bekukan judul", g["freeze"])
    out["tinggi_header"] = v.number("Gaya › tinggi baris judul", g["tinggi_header"], 10, 80)
    c = g.get("cetak") or {}
    out["cetak"] = {"orientasi": v.choice("Cetak › orientasi", c.get("orientasi"), ("landscape", "portrait")),
                    "kertas": v.choice("Cetak › kertas", c.get("kertas"), PAPER),
                    "muat_lebar": v.boolean("Cetak › muat satu lebar halaman", c.get("muat_lebar")),
                    "margin_samping": v.number("Cetak › margin samping", c.get("margin_samping"), 0, 2),
                    "nomor_halaman": v.boolean("Cetak › nomor halaman", c.get("nomor_halaman"))}
    return out


def _matrix(v: _V, w: str, sd: dict, sid: str) -> dict[str, Any]:
    sd = _deep_defaults(sd, DEFAULT_MATRIX)
    allowed = set(DEFAULT_MATRIX) | {"id", "baris_header"}
    extra = set(sd) - allowed
    if extra:
        v.err(w, "bagian tidak dikenal: " + ", ".join(sorted(extra)))
    o: dict[str, Any] = {"id": sid, "jenis": "matriks"}
    o["nama_sheet"] = v.text(f"{w} › nama sheet", sd["nama_sheet"], 60, required=True)
    _sheet_name_chars(v, f"{w} › nama sheet", o["nama_sheet"])
    o["ulang"] = v.choice(f"{w} › pengulangan", sd["ulang"], ("bulan_tipe", "bulan"))
    f = sd["filter"] if isinstance(sd["filter"], dict) else {}
    tipe = f.get("tipe") or []
    if not isinstance(tipe, list):
        v.err(f"{w} › filter tipe", "harus berupa daftar")
        tipe = []
    for t in tipe:
        v.choice(f"{w} › filter tipe", str(t).upper(), TIPE_ALLOWED)
    o["filter"] = {"tipe": [str(t).upper() for t in tipe],
                   "divisi": [v.text(f"{w} › filter divisi", d, 60, allow_vars=False) for d in (f.get("divisi") or [])][:30],
                   "proyek": [v.text(f"{w} › filter proyek", p, 120, allow_vars=False) for p in (f.get("proyek") or [])][:30]}
    judul = sd["judul"] if isinstance(sd["judul"], list) else []
    if len(judul) > 3:
        v.err(f"{w} › judul", "maksimal 3 baris")
    o["judul"] = []
    for i, j in enumerate(judul[:3], start=1):
        j = j if isinstance(j, dict) else {"teks": j}
        o["judul"].append({"teks": v.text(f"{w} › judul baris {i}", j.get("teks"), 200),
                           "gaya": v.choice(f"{w} › gaya judul baris {i}", j.get("gaya") or ("judul" if i == 1 else "catatan"),
                                            ("judul", "subjudul", "catatan")),
                           "gabung": v.boolean(f"{w} › gabung judul baris {i}", bool(j.get("gabung", False)))})
    bt = sd["baris_total_atas"] if isinstance(sd["baris_total_atas"], dict) else {}
    o["baris_total_atas"] = {"aktif": v.boolean(f"{w} › baris total atas", bool(bt.get("aktif", False))),
                             "label": v.text(f"{w} › label total atas", bt.get("label") or "TOTAL", 40, allow_vars=False)}
    o["baris_header"] = 5
    ki = sd["kolom_identitas"] if isinstance(sd["kolom_identitas"], list) else []
    if not ki:
        v.err(f"{w} › kolom identitas", "minimal satu kolom")
    if len(ki) > 15:
        v.err(f"{w} › kolom identitas", "maksimal 15 kolom")
    seen = set()
    o["kolom_identitas"] = []
    for i, c in enumerate(ki[:15], start=1):
        c = c if isinstance(c, dict) else {"kunci": c}
        k = v.choice(f"{w} › kolom identitas {i}", c.get("kunci"), list(IDENT_COLUMNS))
        if k in seen:
            v.err(f"{w} › kolom identitas", f"kolom {k} dipilih lebih dari sekali")
        seen.add(k)
        item = {"kunci": k}
        if c.get("judul") not in (None, ""):
            item["judul"] = v.text(f"{w} › judul kolom {k}", c.get("judul"), 40, allow_vars=False)
        if c.get("lebar") not in (None, ""):
            item["lebar"] = v.number(f"{w} › lebar kolom {k}", c.get("lebar"), 2, 80)
        o["kolom_identitas"].append(item)
    if "NIK" not in seen and "NAMA" not in seen:
        v.err(f"{w} › kolom identitas", "minimal ada kolom NIK atau NAMA")
    kt = sd["kolom_tanggal"] if isinstance(sd["kolom_tanggal"], dict) else {}
    mode = v.choice(f"{w} › mode isi tanggal", kt.get("mode"), DATE_MODES)
    peta = kt.get("peta_kode") if isinstance(kt.get("peta_kode"), dict) else {}
    jenis = peta.get("jenis") or ("hadir" if mode == "hadir" else "shift_ab")
    v.choice(f"{w} › peta kode", jenis, ("shift_ab", "hadir", "rentang_jam", "status"))
    if mode == "hadir" and jenis != "hadir":
        v.err(f"{w} › peta kode", "mode Hadir memakai peta kode 'hadir'")
    if mode == "kode_shift" and jenis == "hadir":
        v.err(f"{w} › peta kode", "mode Kode shift memakai peta 'shift_ab' atau 'rentang_jam'")
    np = {"jenis": jenis, "kode_tidak_pasti": v.code(f"{w} › kode tidak pasti", peta.get("kode_tidak_pasti", "?"), 3)}
    if jenis == "hadir":
        np["kode_hadir"] = v.code(f"{w} › kode hadir", peta.get("kode_hadir", "H"))
    if jenis == "rentang_jam":
        rg = peta.get("rentang") if isinstance(peta.get("rentang"), list) else []
        if not rg:
            v.err(f"{w} › rentang shift", "minimal satu shift bernama")
        if len(rg) > 10:
            v.err(f"{w} › rentang shift", "maksimal 10 shift")
        codes = set()
        np["rentang"] = []
        for i, r in enumerate(rg[:10], start=1):
            r = r if isinstance(r, dict) else {}
            code = v.code(f"{w} › shift {i} kode", r.get("kode"))
            if code in codes:
                v.err(f"{w} › shift {i}", f"kode {code} dipakai dua kali")
            codes.add(code)
            _clock(v, f"{w} › shift {i} jam dari", r.get("dari"))
            _clock(v, f"{w} › shift {i} jam sampai", r.get("sampai"))
            np["rentang"].append({"label": v.text(f"{w} › shift {i} nama", r.get("label") or code, 40, allow_vars=False),
                                  "kode": code, "dari": str(r.get("dari") or "").strip(), "sampai": str(r.get("sampai") or "").strip()})
    if mode == "lembur_jam":
        lc = kt.get("lembur") if isinstance(kt.get("lembur"), dict) else {}
        sel = lc.get("selesai") if isinstance(lc.get("selesai"), dict) else {"A": "19:00", "B": "07:00"}
        for k2, t in sel.items():
            _clock(v, f"{w} › jam selesai shift {k2}", t)
        lembur_cfg = {"selesai": {str(k2): str(t).strip() for k2, t in list(sel.items())[:10]},
                      "minimal_menit": v.number(f"{w} › lembur minimal (menit)", lc.get("minimal_menit", 60), 0, 600, integer=True),
                      "pembulatan": v.choice(f"{w} › pembulatan lembur", lc.get("pembulatan") or "jam_penuh", ("jam_penuh", "setengah_jam"))}
    else:
        lembur_cfg = None
    o["kolom_tanggal"] = {"mode": mode, "jumlah": v.choice(f"{w} › jumlah kolom tanggal", str(kt.get("jumlah")), ("31", "bulan")),
                          "lebar": v.number(f"{w} › lebar kolom tanggal", kt.get("lebar"), 2, 20),
                          "judul": v.text(f"{w} › judul kolom tanggal", kt.get("judul"), 120), "peta_kode": np}
    if lembur_cfg:
        o["kolom_tanggal"]["lembur"] = lembur_cfg
    kr = sd["kolom_ringkasan"] if isinstance(sd["kolom_ringkasan"], list) else []
    if len(kr) > 12:
        v.err(f"{w} › kolom ringkasan", "maksimal 12 kolom")
    o["kolom_ringkasan"] = []
    for i, s in enumerate(kr[:12], start=1):
        s = s if isinstance(s, dict) else {}
        k = v.choice(f"{w} › ringkasan {i}", s.get("kunci"), ("total_hadir", "hitung_kode", "total_lembur"))
        item = {"kunci": k, "judul": v.text(f"{w} › ringkasan {i} judul", s.get("judul") or {"total_hadir": "TOTAL HADIR",
                "hitung_kode": f"KODE {s.get('kode') or ''}".strip(), "total_lembur": "TOTAL LEMBUR"}.get(k, ""), 40, allow_vars=False),
                "lebar": v.number(f"{w} › ringkasan {i} lebar", s.get("lebar", 11), 2, 40)}
        if k == "total_hadir":
            item["rumus"] = v.choice(f"{w} › ringkasan {i} rumus", s.get("rumus") or "kode", ("kode", "hari_unik"))
            item["bobot_gabungan"] = v.number(f"{w} › ringkasan {i} bobot hari dua shift", s.get("bobot_gabungan", 1), 0, 3, integer=True)
        elif k == "hitung_kode":
            item["kode"] = v.code(f"{w} › ringkasan {i} kode", s.get("kode"))
            item["cocok"] = v.choice(f"{w} › ringkasan {i} pencocokan", s.get("cocok") or "persis", ("persis", "mengandung"))
        elif k == "total_lembur" and s.get("sheet"):
            item["sheet"] = str(s.get("sheet"))
        o["kolom_ringkasan"].append(item)
    keys = [s["kunci"] for s in o["kolom_ringkasan"]]
    if keys.count("total_hadir") > 1:
        v.err(f"{w} › kolom ringkasan", "TOTAL HADIR hanya boleh satu")
    kn = sd["kolom_nilai"] if isinstance(sd["kolom_nilai"], dict) else {}
    o["kolom_nilai"] = {"aktif": v.boolean(f"{w} › kolom nilai bantu", bool(kn.get("aktif", False)))}
    if o["kolom_nilai"]["aktif"]:
        if "total_hadir" not in keys:
            v.err(f"{w} › kolom nilai bantu", "butuh kolom ringkasan TOTAL HADIR")
        o["kolom_nilai"].update({
            "tarif_per_hari": v.number(f"{w} › tarif per hari", kn.get("tarif_per_hari", 0), 0, 10_000_000),
            "potongan": v.number(f"{w} › potongan", kn.get("potongan", 0), 0, 100_000_000),
            "judul_nilai": v.text(f"{w} › judul kolom nilai", kn.get("judul_nilai") or "NILAI (BANTU, BUKAN PAYROLL)", 40, allow_vars=False),
            "judul_hasil": v.text(f"{w} › judul kolom hasil", kn.get("judul_hasil") or "HASIL (BANTU, BUKAN PAYROLL)", 40, allow_vars=False)})
    ki2 = sd["kolom_info"] if isinstance(sd["kolom_info"], list) else []
    o["kolom_info"] = []
    for i, c in enumerate(ki2[:5], start=1):
        c = c if isinstance(c, dict) else {"kunci": c}
        item = {"kunci": v.choice(f"{w} › kolom info {i}", c.get("kunci"), list(INFO_COLUMNS))}
        if c.get("judul"):
            item["judul"] = v.text(f"{w} › kolom info {i} judul", c.get("judul"), 40, allow_vars=False)
        if c.get("lebar") not in (None, ""):
            item["lebar"] = v.number(f"{w} › kolom info {i} lebar", c.get("lebar"), 2, 80)
        o["kolom_info"].append(item)
    rb = sd["rekap_bawah"] if isinstance(sd["rekap_bawah"], dict) else {}
    tpt = rb.get("total_per_tanggal") if isinstance(rb.get("total_per_tanggal"), dict) else {}
    tl = rb.get("total_lembur") if isinstance(rb.get("total_lembur"), dict) else {}
    pk = rb.get("per_kode") if isinstance(rb.get("per_kode"), list) else []
    if len(pk) > 12:
        v.err(f"{w} › rekap per kode", "maksimal 12 baris")
    o["rekap_bawah"] = {
        "total_per_tanggal": {"aktif": v.boolean(f"{w} › rekap total per tanggal", bool(tpt.get("aktif", False))),
                              "label": v.text(f"{w} › label total per tanggal", tpt.get("label") or "TOTAL KEHADIRAN PER TANGGAL", 60, allow_vars=False)},
        "per_kode": [{"label": v.text(f"{w} › rekap kode {i} label", (p or {}).get("label") or (p or {}).get("kode"), 40, allow_vars=False),
                      "kode": v.code(f"{w} › rekap kode {i}", (p or {}).get("kode"))} for i, p in enumerate(pk[:12], start=1)],
        "total_lembur": {"aktif": v.boolean(f"{w} › rekap total lembur", bool(tl.get("aktif", False))),
                         "label": v.text(f"{w} › label total lembur", tl.get("label") or "TOTAL LEMBUR", 40, allow_vars=False)},
        "keterangan": v.text(f"{w} › keterangan bawah", rb.get("keterangan") or "", 300)}
    if tl.get("sheet"):
        o["rekap_bawah"]["total_lembur"]["sheet"] = str(tl["sheet"])
    o["lewati_jika_kosong"] = v.boolean(f"{w} › lewati bila kosong", bool(sd.get("lewati_jika_kosong", True)))
    return o


def describe() -> dict[str, Any]:
    """Pilihan untuk editor formulir di dashboard."""
    return {"skema": SCHEMA_VERSION, "jenis_sheet": SHEET_KIND_LABEL, "mode_tanggal": MODE_LABEL,
            "kolom_identitas": {k: {"judul": t[0], "lebar": t[1], "disamarkan": t[4]} for k, t in IDENT_COLUMNS.items()},
            "kolom_info": {k: {"judul": t[0], "lebar": t[1]} for k, t in INFO_COLUMNS.items()},
            "variabel": list(VARIABLES), "tipe": list(TIPE_ALLOWED), "kertas": {str(k): n for k, n in PAPER.items()},
            "font": list(FONTS), "default_sheet": DEFAULT_MATRIX, "default_gaya": DEFAULT_GAYA}
