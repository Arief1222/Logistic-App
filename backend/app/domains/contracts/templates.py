"""V57 — Membuat dokumen PKWT / PKHL dari templat Word (.docx).

Templat berisi penanda {{NAMA}}, {{NIK}}, dst. Penanda boleh terpecah dalam beberapa "run" Word; pengisian dilakukan per
paragraf (format paragraf tetap, format huruf di dalam paragraf yang berisi penanda mengikuti run pertama).
Templat bawaan hanya kerangka ringkas — unggah templat resmi perusahaan Anda lewat menu PKWT/PKHL.
"""
from __future__ import annotations

import io
import re
from datetime import date
from typing import Any

PLACEHOLDERS = {
    "NOMOR": "Nomor perjanjian", "NAMA": "Nama karyawan", "NIK": "NIK KTP", "TEMPAT_LAHIR": "Tempat lahir",
    "TANGGAL_LAHIR": "Tanggal lahir", "JENIS_KELAMIN": "Jenis kelamin", "ALAMAT": "Alamat sesuai KTP", "POSISI": "Posisi / jabatan",
    "SITE": "Site penempatan", "KLIEN": "Perusahaan klien / pengguna jasa", "UPAH": "Upah (angka)", "UPAH_TERBILANG": "Upah (terbilang)",
    "SATUAN_UPAH": "Satuan upah (per hari / per bulan)", "TANGGAL_MULAI": "Tanggal mulai", "TANGGAL_BERAKHIR": "Tanggal berakhir",
    "JANGKA_WAKTU": "Jangka waktu (mis. 12 bulan)", "KOTA": "Kota penandatanganan", "TANGGAL_TTD": "Tanggal tanda tangan",
    "PERUSAHAAN": "Nama perusahaan", "ALAMAT_PERUSAHAAN": "Alamat perusahaan", "PIHAK_PERTAMA": "Nama penanda tangan perusahaan",
    "JABATAN_PIHAK_PERTAMA": "Jabatan penanda tangan perusahaan",
}
BULAN = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"]
ROMAWI = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII"]


def tgl(iso: str) -> str:
    try:
        d = date.fromisoformat(str(iso)[:10])
        return f"{d.day:02d} {BULAN[d.month - 1]} {d.year}"
    except ValueError:
        return str(iso or "")


def terbilang(n: int) -> str:
    n = int(round(n or 0))
    s = ["", "satu", "dua", "tiga", "empat", "lima", "enam", "tujuh", "delapan", "sembilan", "sepuluh", "sebelas"]
    def t(x: int) -> str:
        if x < 12: return s[x]
        if x < 20: return t(x - 10) + " belas"
        if x < 100: return t(x // 10) + " puluh " + t(x % 10)
        if x < 200: return "seratus " + t(x - 100)
        if x < 1000: return t(x // 100) + " ratus " + t(x % 100)
        if x < 2000: return "seribu " + t(x - 1000)
        if x < 10**6: return t(x // 1000) + " ribu " + t(x % 1000)
        if x < 10**9: return t(x // 10**6) + " juta " + t(x % 10**6)
        return t(x // 10**9) + " miliar " + t(x % 10**9)
    return re.sub(r"\s+", " ", t(n)).strip() or "nol"


def months_between(start: str, end: str) -> str:
    try:
        a, b = date.fromisoformat(start), date.fromisoformat(end)
    except ValueError:
        return ""
    days = (b - a).days + 1
    m = (b.year - a.year) * 12 + b.month - a.month + (1 if b.day >= a.day else 0)
    return f"{days} hari" if days < 60 else f"{m} bulan"


def format_number(pattern: str, seq: int, kind: str, when: date, code: str = "") -> str:
    """Pola nomor, mis. '{SEQ}/PKWT-DIRECT/HRD-SIG/{KODE}/{BULAN_ROMAWI}/{TAHUN}'."""
    return (pattern.replace("{SEQ}", str(seq)).replace("{SEQ4}", f"{seq:04d}").replace("{JENIS}", kind.upper())
            .replace("{KODE}", code).replace("{BULAN_ROMAWI}", ROMAWI[when.month - 1]).replace("{BULAN}", f"{when.month:02d}")
            .replace("{TAHUN}", str(when.year)))


def default_template(kind: str) -> bytes:
    from docx import Document
    from docx.enum.text import WD_ALIGN_PARAGRAPH
    from docx.shared import Pt
    title = "PERJANJIAN KERJA WAKTU TERTENTU" if kind == "pkwt" else "PERJANJIAN KERJA HARIAN LEPAS"
    d = Document()
    st = d.styles["Normal"]; st.font.name = "Times New Roman"; st.font.size = Pt(11)
    def p(text: str = "", bold: bool = False, center: bool = False) -> None:
        para = d.add_paragraph(); run = para.add_run(text); run.bold = bold
        if center: para.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p(title, True, True); p("NOMOR : {{NOMOR}}", True, True); p()
    p("Yang bertanda tangan di bawah ini:")
    p("1. Nama Lengkap : {{PIHAK_PERTAMA}}"); p("   Jabatan : {{JABATAN_PIHAK_PERTAMA}}"); p("   Instansi : {{PERUSAHAAN}}")
    p("   Alamat : {{ALAMAT_PERUSAHAAN}}")
    p("   Bertindak untuk dan atas nama {{PERUSAHAAN}}, selanjutnya disebut PIHAK PERTAMA.")
    p("2. Nama Lengkap : {{NAMA}}"); p("   Jenis Kelamin : {{JENIS_KELAMIN}}"); p("   Tempat/Tanggal Lahir : {{TEMPAT_LAHIR}}, {{TANGGAL_LAHIR}}")
    p("   No. KTP : {{NIK}}"); p("   Alamat Sesuai KTP : {{ALAMAT}}")
    p("   Bertindak untuk dan atas nama pribadi, selanjutnya disebut PIHAK KEDUA."); p()
    p("Pasal 1 — Pengikatan Diri dan Jangka Waktu", True, True)
    p("1. PIHAK KEDUA bekerja sebagai karyawan {{PERUSAHAAN}} di posisi {{POSISI}} dan ditempatkan di {{KLIEN}} ({{SITE}}).")
    p("2. Perjanjian ini terhitung mulai tanggal {{TANGGAL_MULAI}} sampai dengan {{TANGGAL_BERAKHIR}} ({{JANGKA_WAKTU}}).")
    p("Pasal 2 — Upah", True, True)
    p("1. Upah PIHAK KEDUA sebesar Rp {{UPAH}} ({{UPAH_TERBILANG}} rupiah) {{SATUAN_UPAH}}.")
    p("Pasal 3 — Ketentuan Lain", True, True)
    p("[Templat bawaan ringkas. Unggah templat resmi perusahaan (berisi seluruh pasal) di menu PKWT/PKHL → Templat dokumen.]")
    p(); p("Ditandatangani di {{KOTA}}, {{TANGGAL_TTD}}."); p()
    t = d.add_table(rows=2, cols=2)
    t.cell(0, 0).text = "PIHAK PERTAMA"; t.cell(0, 1).text = "PIHAK KEDUA"
    t.cell(1, 0).text = "\n\n\n{{PIHAK_PERTAMA}}"; t.cell(1, 1).text = "\n\n\n{{NAMA}}"
    buf = io.BytesIO(); d.save(buf)
    return buf.getvalue()


def _container(c: Any):
    for p in c.paragraphs:
        yield p
    for t in c.tables:
        for row in t.rows:
            for cell in row.cells:
                yield from _container(cell)


def _paragraphs(doc: Any):
    yield from _container(doc)
    for s in doc.sections:
        for part in (s.header, s.footer):
            yield from _container(part)


def placeholders_in(content: bytes) -> list[str]:
    from docx import Document
    doc = Document(io.BytesIO(content))
    found: set[str] = set()
    for p in _paragraphs(doc):
        found.update(re.findall(r"\{\{\s*([A-Z_]+)\s*\}\}", p.text))
    return sorted(found)


def fill(content: bytes, values: dict[str, str]) -> bytes:
    from docx import Document
    doc = Document(io.BytesIO(content))
    rx = re.compile(r"\{\{\s*([A-Z_]+)\s*\}\}")
    for p in _paragraphs(doc):
        if "{{" not in p.text:
            continue
        new = rx.sub(lambda m: str(values.get(m.group(1), m.group(0))), p.text)
        if new != p.text and p.runs:
            p.runs[0].text = new
            for r in p.runs[1:]:
                r.text = ""
    buf = io.BytesIO(); doc.save(buf)
    return buf.getvalue()
