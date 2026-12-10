"""V60 — Pembuat gambar form absensi harian sintetis (9 kolom) untuk menguji mesin OCR tanpa data asli."""
from __future__ import annotations

import io
from typing import Any

from PIL import Image, ImageDraw, ImageFont

FONT_PATHS = ("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
              "C:\\Windows\\Fonts\\arial.ttf", "DejaVuSans.ttf")

# kolom: No, Nama, Clock-in, Clock-out, Sakit, Izin, Alpha, Keterlambatan, Keterangan
XS = [20, 60, 330, 420, 510, 580, 650, 720, 820, 1100]
HEADER_TOP, DATA_TOP, PITCH = 90, 130, 30

DEFAULT_ROWS: list[dict[str, Any]] = [
    {"nama": "BUDI SANTOSO", "st": "H"},
    {"nama": "SITI AMINAH", "st": "H"},
    {"nama": "DIO FANDJUDA", "st": "H", "ket": "PHL 1 HARI"},
    {"nama": "AGUS WIJAYA", "st": "I", "ket": "IZIN"},
    {"nama": "RINA MARLINA", "st": "S"},
    {"nama": "EKO PRASETYO", "st": "H", "ket": "PHL 08.00 - 10.00 LEMBUR 2 JAM"},
    {"nama": "TONO HARTONO", "st": "A"},
    {"nama": "LINA SARI", "st": "H"},
]


def _font(size: int):
    for p in FONT_PATHS:
        try:
            return ImageFont.truetype(p, size)
        except OSError:
            continue
    return ImageFont.load_default()


def _check(d: ImageDraw.ImageDraw, x0: int, x1: int, y0: int, y1: int) -> None:
    cx, cy = (x0 + x1) // 2, (y0 + y1) // 2
    d.line([(cx - 8, cy), (cx - 2, cy + 7), (cx + 9, cy - 8)], fill=0, width=3)


def build_form(rows: list[dict[str, Any]] | None = None, date_text: str = "12-11-2026", *, cut_last_line: bool = False,
               title: str = "J&T CARGO - PT LENO") -> bytes:
    rows = DEFAULT_ROWS if rows is None else rows
    n = len(rows)
    bottom = DATA_TOP + n * PITCH
    height = bottom + (PITCH + 6 if cut_last_line else 20)
    img = Image.new("L", (1120, height), 255)
    d = ImageDraw.Draw(img)
    f = _font(15)
    # kotak judul + tanggal
    d.rectangle([20, 8, 1100, HEADER_TOP - 14], outline=0, width=2)
    d.text((90, 14), title, fill=0, font=_font(17))
    d.text((90, 40), f"ABSENSI HARIAN   {date_text}", fill=0, font=_font(17))
    # baris header tabel (tinggi 40 supaya beda dari pitch baris data)
    labels = ["No", "Nama", "Clock-in", "Clock-out", "Sakit", "Izin", "Alpha", "Telat", "Keterangan"]
    d.line([(XS[0], HEADER_TOP), (XS[-1], HEADER_TOP)], fill=0, width=2)
    for i, t in enumerate(labels):
        d.text((XS[i] + 4, HEADER_TOP + 12), t, fill=0, font=_font(13))
    # garis horizontal baris data
    last = bottom if not cut_last_line else None
    for k in range(n + 1):
        y = DATA_TOP + k * PITCH
        if k == n and last is None:
            break
        d.line([(XS[0], y), (XS[-1], y)], fill=0, width=2)
    # garis vertikal
    y_end = bottom if not cut_last_line else height - 1
    for x in XS:
        d.line([(x, HEADER_TOP), (x, y_end)], fill=0, width=2)
    # isi
    for k, r in enumerate(rows):
        y0 = DATA_TOP + k * PITCH
        y1 = y0 + PITCH
        d.text((XS[0] + 8, y0 + 6), str(k + 1), fill=0, font=f)
        d.text((XS[1] + 6, y0 + 6), r["nama"], fill=0, font=f)
        st = r.get("st", "")
        cols = {"H": (2, 3), "S": (4,), "I": (5,), "A": (6,)}.get(st, ())
        if r.get("only_in"):
            cols = (2,)
        for c in cols:
            _check(d, XS[c], XS[c + 1], y0, y1)
        if r.get("telat"):
            d.text((XS[7] + 6, y0 + 6), r["telat"], fill=0, font=f)
        if r.get("ket"):
            d.text((XS[8] + 6, y0 + 6), r["ket"], fill=0, font=_font(12))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()
