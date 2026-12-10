"""V58 — Excel dikerjakan di server (B11).

Modul GW & SCM tidak lagi memuat pustaka Excel di browser (SheetJS 424 KB di SCM, ExcelJS dari CDN di GW).
* Baca  : file .xlsx/.xlsm/.csv dikirim ke server → dikembalikan dalam bentuk yang sama dengan SheetJS
          ({SheetNames, Sheets:{nama:{"!ref", "A1":{v,t,w}}}}) atau baris sederhana (GW).
* Tulis : modul menyusun isi workbook seperti biasa (objek sheet SheetJS, atau perekam ExcelJS-lite di GW),
          lalu server membuat file .xlsx dengan openpyxl — termasuk gaya, format angka, gabung sel, lebar kolom,
          baris beku, dan pengaturan cetak.
"""
from __future__ import annotations

import csv
import io
import re
from datetime import date, datetime, time
from typing import Any

from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import column_index_from_string, get_column_letter
from openpyxl.utils.cell import coordinate_from_string, range_boundaries
from openpyxl.worksheet.datavalidation import DataValidation

EPOCH = datetime(1899, 12, 30)
MAX_CELLS = 400_000


def _serial(v: datetime | date | time) -> float:
    if isinstance(v, time):
        return (v.hour * 3600 + v.minute * 60 + v.second) / 86400
    if not isinstance(v, datetime):
        v = datetime(v.year, v.month, v.day)
    d = v - EPOCH
    return d.days + d.seconds / 86400


def _fmt_w(v: Any) -> str:
    if isinstance(v, datetime):
        d = f"{v.day}/{v.month}/{v.year}"
        return d if (v.hour, v.minute, v.second) == (0, 0, 0) else f"{d} {v.hour:02d}:{v.minute:02d}"
    if isinstance(v, date):
        return f"{v.day}/{v.month}/{v.year}"
    if isinstance(v, time):
        return v.strftime("%H:%M")
    if isinstance(v, bool):
        return "TRUE" if v else "FALSE"
    if isinstance(v, float) and v.is_integer():
        return str(int(v))
    return "" if v is None else str(v)


def _load(data: bytes, filename: str):
    name = (filename or "").lower()
    if name.endswith(".csv") or name.endswith(".txt"):
        text = data.decode("utf-8-sig", errors="replace")
        dialect = csv.Sniffer().sniff(text[:4096], delimiters=",;\t") if text.strip() else csv.excel
        rows = list(csv.reader(io.StringIO(text), dialect))
        return [("Sheet1", rows)]
    if name.endswith(".xls") and not data[:4] == b"PK\x03\x04":
        raise ValueError("File .xls (Excel 97-2003) belum didukung. Buka di Excel lalu simpan sebagai .xlsx.")
    wb = load_workbook(io.BytesIO(data), data_only=True, read_only=True)
    out = []
    for ws in wb.worksheets:
        out.append((ws.title, [list(r) for r in ws.iter_rows(values_only=True)]))
    wb.close()
    return out


def read_sheetjs(data: bytes, filename: str) -> dict[str, Any]:
    """Bentuk sama dengan XLSX.read(...) SheetJS (cukup untuk sheet_to_json / sheet_to_csv)."""
    names, sheets, total = [], {}, 0
    for title, rows in _load(data, filename):
        cells: dict[str, Any] = {}
        maxr = maxc = 0
        for ri, row in enumerate(rows):
            for ci, v in enumerate(row or []):
                if v is None or v == "":
                    continue
                total += 1
                if total > MAX_CELLS:
                    raise ValueError("File terlalu besar (lebih dari 400.000 sel).")
                if isinstance(v, bool):
                    c = {"t": "b", "v": v}
                elif isinstance(v, (int, float)):
                    c = {"t": "n", "v": v}
                elif isinstance(v, (datetime, date, time)):
                    c = {"t": "n", "v": _serial(v)}
                else:
                    c = {"t": "s", "v": str(v)}
                c["w"] = _fmt_w(v)
                cells[f"{get_column_letter(ci + 1)}{ri + 1}"] = c
                maxr, maxc = max(maxr, ri + 1), max(maxc, ci + 1)
        cells["!ref"] = f"A1:{get_column_letter(max(1, maxc))}{max(1, maxr)}"
        names.append(title)
        sheets[title] = cells
    return {"SheetNames": names, "Sheets": sheets}


def read_rows(data: bytes, filename: str, max_per_sheet: int = 2000, max_cols: int = 60) -> dict[str, Any]:
    """Untuk GW: baris per sheet seperti xlsxCore lama ({sheet, n, cells})."""
    out, truncated = [], False
    for title, rows in _load(data, filename):
        k = 0
        for ri, row in enumerate(rows):
            arr = []
            for v in list(row or [])[:max_cols]:
                if v is None:
                    arr.append("")
                elif isinstance(v, bool):
                    arr.append("TRUE" if v else "FALSE")
                elif isinstance(v, (datetime, date, time)):
                    arr.append(_serial(v))
                else:
                    arr.append(v)
            while arr and not str(arr[-1]).strip():
                arr.pop()
            if not arr:
                continue
            if k >= max_per_sheet:
                truncated = True
                break
            k += 1
            out.append({"sheet": title, "n": ri + 1, "cells": arr})
    return {"rows": out, "truncated": truncated}


# ---------------------------------------------------------------------------
# Gaya
# ---------------------------------------------------------------------------
def _color(c: Any) -> str | None:
    if not c:
        return None
    if isinstance(c, str):
        h = c.lstrip("#")
    else:
        h = str(c.get("argb") or c.get("rgb") or "")
    if not re.fullmatch(r"[0-9A-Fa-f]{6}|[0-9A-Fa-f]{8}", h):
        return None
    return ("FF" + h if len(h) == 6 else h).upper()


def _font(f: dict[str, Any] | None) -> Font | None:
    if not f:
        return None
    return Font(name=f.get("name"), size=f.get("sz") or f.get("size"), bold=bool(f.get("bold")), italic=bool(f.get("italic")),
                underline="single" if f.get("underline") else None, strike=bool(f.get("strike")), color=_color(f.get("color")))


def _fill(f: dict[str, Any] | None) -> PatternFill | None:
    if not f:
        return None
    col = _color(f.get("fgColor") or f.get("bgColor"))
    pt = f.get("patternType") or f.get("pattern") or ("solid" if col else None)
    if not pt or pt == "none":
        return None
    return PatternFill(fill_type=pt, fgColor=col or "FFFFFFFF", bgColor=col or "FFFFFFFF")


H_MAP = {"centerContinuous": "centerContinuous"}


def _align(a: dict[str, Any] | None) -> Alignment | None:
    if not a:
        return None
    v = a.get("vertical")
    return Alignment(horizontal=H_MAP.get(a.get("horizontal"), a.get("horizontal")), vertical="center" if v == "middle" else v,
                     wrap_text=bool(a.get("wrapText")), text_rotation=a.get("textRotation") or 0, indent=a.get("indent") or 0)


def _side(s: Any) -> Side:
    if not s:
        return Side()
    return Side(style=s.get("style") or "thin", color=_color(s.get("color")))


def _border(b: dict[str, Any] | None) -> Border | None:
    if not b:
        return None
    return Border(top=_side(b.get("top")), bottom=_side(b.get("bottom")), left=_side(b.get("left")), right=_side(b.get("right")))


def _apply_style(cell, st: dict[str, Any] | None, numfmt: str | None = None) -> None:
    st = st or {}
    for attr, fn, key in (("font", _font, "font"), ("fill", _fill, "fill"), ("alignment", _align, "alignment"), ("border", _border, "border")):
        val = fn(st.get(key))
        if val is not None:
            setattr(cell, attr, val)
    nf = numfmt or st.get("numFmt")
    if nf:
        cell.number_format = nf


def _value(cell, v: Any, t: str | None = None, f: str | None = None) -> None:
    if f:
        cell.value = "=" + str(f).lstrip("=")
    elif t == "d" and isinstance(v, str):
        try:
            cell.value = datetime.fromisoformat(v.replace("Z", ""))
        except ValueError:
            cell.value = v
    else:
        cell.value = v


def _safe_title(name: Any, used: set[str]) -> str:
    t = re.sub(r"[\[\]:*?/\\]", "-", str(name or "Sheet"))[:31] or "Sheet"
    base, i = t, 2
    while t in used:
        t = (base[:28] + f" {i}")[:31]
        i += 1
    used.add(t)
    return t


def _xml_esc(t: str) -> str:
    return t.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace('"', "&quot;")


def _with_cached_values(data: bytes, cached: list[dict[str, Any]]) -> bytes:
    """openpyxl menyimpan rumus tanpa nilai hasil. Sisipkan nilai yang sudah dihitung modul agar file langsung
    terbaca benar di pratinjau (HP, Drive) dan saat diimpor balik tanpa dibuka di Excel dulu.
    Excel tetap menghitung ulang saat file dibuka (fullCalcOnLoad)."""
    if not any(cached):
        return data
    import zipfile
    src = zipfile.ZipFile(io.BytesIO(data))
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as dst:
        for item in src.infolist():
            raw = src.read(item.filename)
            m = re.fullmatch(r"xl/worksheets/sheet(\d+)\.xml", item.filename)
            if m and int(m.group(1)) - 1 < len(cached) and cached[int(m.group(1)) - 1]:
                vals = cached[int(m.group(1)) - 1]
                xml = raw.decode("utf-8")

                def fix(mm: re.Match) -> str:
                    addr, attrs, formula = mm.group(1), mm.group(2) or "", mm.group(3)
                    if addr not in vals:
                        return mm.group(0)
                    v = vals[addr]
                    attrs = re.sub(r'\s+t="[^"]*"', "", attrs)
                    if isinstance(v, bool):
                        return f'<c r="{addr}"{attrs} t="b"><f>{formula}</f><v>{int(v)}</v></c>'
                    if isinstance(v, (int, float)):
                        return f'<c r="{addr}"{attrs}><f>{formula}</f><v>{repr(float(v)) if isinstance(v, float) else v}</v></c>'
                    return f'<c r="{addr}"{attrs} t="str"><f>{formula}</f><v>{_xml_esc(str(v))}</v></c>'

                xml = re.sub(r'<c r="([A-Z]+\d+)"((?:\s+[a-z]+="[^"]*")*)><f>(.*?)</f>(?:<v\s*/>|<v></v>)?</c>', fix, xml)
                raw = xml.encode("utf-8")
            dst.writestr(item, raw)
    return out.getvalue()


def build_sheetjs(book: dict[str, Any]) -> bytes:
    """Workbook dari objek SheetJS (xlsx-js-style): sel {v,t,f,z,s}, '!merges', '!cols', '!rows'."""
    wb = Workbook()
    wb.remove(wb.active)
    used: set[str] = set()
    sheets = book.get("Sheets") or {}
    cached: list[dict[str, Any]] = []
    for name in book.get("SheetNames") or list(sheets):
        src = sheets.get(name) or {}
        ws = wb.create_sheet(_safe_title(name, used))
        cache: dict[str, Any] = {}
        cached.append(cache)
        n = 0
        for addr, c in src.items():
            if addr.startswith("!") or not isinstance(c, dict):
                continue
            n += 1
            if n > MAX_CELLS:
                raise ValueError("Workbook terlalu besar.")
            cell = ws[addr]
            _value(cell, c.get("v"), c.get("t"), c.get("f"))
            if c.get("f") and c.get("v") not in (None, ""):
                cache[addr.upper()] = c.get("v")
            _apply_style(cell, c.get("s"), c.get("z"))
        for m in src.get("!merges") or []:
            s, e = m.get("s") or {}, m.get("e") or {}
            ws.merge_cells(start_row=s.get("r", 0) + 1, start_column=s.get("c", 0) + 1, end_row=e.get("r", 0) + 1, end_column=e.get("c", 0) + 1)
        for i, col in enumerate(src.get("!cols") or []):
            if col and (col.get("wch") or col.get("width") or col.get("wpx")):
                ws.column_dimensions[get_column_letter(i + 1)].width = col.get("wch") or col.get("width") or (col.get("wpx") / 7)
            if col and col.get("hidden"):
                ws.column_dimensions[get_column_letter(i + 1)].hidden = True
        for i, row in enumerate(src.get("!rows") or []):
            if row and (row.get("hpt") or row.get("hpx")):
                ws.row_dimensions[i + 1].height = row.get("hpt") or row.get("hpx") * 0.75
        fr = src.get("!freeze")
        if isinstance(fr, str):
            ws.freeze_panes = fr
    buf = io.BytesIO()
    wb.save(buf)
    return _with_cached_values(buf.getvalue(), cached)


def build_exceljs(book: dict[str, Any]) -> bytes:
    """Workbook dari rekaman ExcelJS-lite (GW)."""
    wb = Workbook()
    wb.remove(wb.active)
    used: set[str] = set()
    cached: list[dict[str, Any]] = []
    images = _decode_images(book.get("images"))
    for sh in book.get("sheets") or []:
        ws = wb.create_sheet(_safe_title(sh.get("name"), used))
        cache: dict[str, Any] = {}
        cached.append(cache)
        cols = sh.get("cols") or {}
        for k, c in cols.items():
            letter = get_column_letter(int(k))
            if c.get("width"):
                ws.column_dimensions[letter].width = c["width"]
            if c.get("hidden"):
                ws.column_dimensions[letter].hidden = True
        col_fmt = {int(k): c.get("numFmt") for k, c in cols.items() if c.get("numFmt")}
        col_font = {int(k): c.get("font") for k, c in cols.items() if c.get("font")}
        rows = sh.get("rows") or {}
        for k, r in rows.items():
            if r.get("height"):
                ws.row_dimensions[int(k)].height = r["height"]
            if r.get("hidden"):
                ws.row_dimensions[int(k)].hidden = True
        row_font = {int(k): r.get("font") for k, r in rows.items() if r.get("font")}
        n = 0
        for addr, c in (sh.get("cells") or {}).items():
            n += 1
            if n > MAX_CELLS:
                raise ValueError("Workbook terlalu besar.")
            cell = ws[addr]
            v = c.get("value")
            if isinstance(v, dict):
                if "formula" in v or "sharedFormula" in v:
                    cell.value = "=" + str(v.get("formula") or "").lstrip("=")
                    if v.get("result") is not None and not isinstance(v.get("result"), (dict, list)):
                        cache[addr.upper()] = v["result"]
                elif "richText" in v:
                    cell.value = "".join(str(x.get("text", "")) for x in v["richText"])
                elif "text" in v:
                    cell.value = v.get("text")
                elif "date" in v:
                    cell.value = datetime.fromisoformat(str(v["date"]).replace("Z", ""))
                else:
                    cell.value = v.get("result")
            else:
                cell.value = v
            col_i, row_i = column_index_from_string(coordinate_from_string(addr)[0]), coordinate_from_string(addr)[1]
            style = {"font": c.get("font") or row_font.get(row_i) or col_font.get(col_i), "fill": c.get("fill"), "alignment": c.get("alignment"),
                     "border": c.get("border")}
            _apply_style(cell, style, c.get("numFmt") or col_fmt.get(col_i))
            dv = c.get("dataValidation")
            if dv and dv.get("type") == "list" and dv.get("formulae"):
                val = DataValidation(type="list", formula1=str(dv["formulae"][0]), allow_blank=bool(dv.get("allowBlank", True)))
                ws.add_data_validation(val)
                val.add(addr)
        for m in sh.get("merges") or []:
            try:
                ws.merge_cells(m)
            except ValueError:
                pass
        for v in sh.get("views") or []:
            if v.get("state") == "frozen":
                x, y = int(v.get("xSplit") or 0), int(v.get("ySplit") or 0)
                if x or y:
                    ws.freeze_panes = f"{get_column_letter(x + 1)}{y + 1}"
        ps = sh.get("pageSetup") or {}
        if ps.get("orientation") in ("landscape", "portrait"):
            ws.page_setup.orientation = ps["orientation"]
        if ps.get("paperSize"):
            ws.page_setup.paperSize = int(ps["paperSize"])
        if ps.get("fitToPage"):
            ws.sheet_properties.pageSetUpPr.fitToPage = True
            ws.page_setup.fitToWidth = int(ps.get("fitToWidth") or 1)
            ws.page_setup.fitToHeight = int(ps.get("fitToHeight") or 0)
        for cf in sh.get("conditional") or []:
            _conditional(ws, cf)
        if sh.get("state") in ("hidden", "veryHidden"):
            ws.sheet_state = "hidden"
        for im in (sh.get("images") or [])[:MAX_IMAGES]:
            _add_image(ws, images, im)
    if wb.worksheets and all(w.sheet_state != "visible" for w in wb.worksheets):
        wb.worksheets[0].sheet_state = "visible"
    if not wb.worksheets:
        wb.create_sheet("Sheet1")
    buf = io.BytesIO()
    wb.save(buf)
    return _with_cached_values(buf.getvalue(), cached)


MAX_IMAGES = 12
MAX_IMAGE_BYTES = 2 * 1024 * 1024


def _decode_images(items: Any) -> list[bytes | None]:
    """V59: gambar tanda tangan dari ExcelJS-lite (data URL base64). Hanya PNG/JPEG, ukuran dibatasi."""
    import base64
    out: list[bytes | None] = []
    for it in (items or [])[:MAX_IMAGES]:
        raw = str((it or {}).get("base64") or "")
        raw = raw.split(",", 1)[1] if raw.startswith("data:") else raw
        try:
            data = base64.b64decode(raw, validate=False)
        except Exception:
            data = b""
        ok = len(data) <= MAX_IMAGE_BYTES and (data.startswith(b"\x89PNG\r\n\x1a\n") or data.startswith(b"\xff\xd8\xff"))
        out.append(data if ok else None)
    return out


def _add_image(ws, images: list[bytes | None], im: dict[str, Any]) -> None:
    try:
        from openpyxl.drawing.image import Image as XLImage
        idx = int(im.get("id"))
        data = images[idx] if 0 <= idx < len(images) else None
        if not data:
            return
        img = XLImage(io.BytesIO(data))
        ext = im.get("ext") or {}
        if ext.get("width") and ext.get("height"):
            img.width, img.height = float(ext["width"]), float(ext["height"])
        tl = im.get("tl") or {}
        col, row = max(0, int(float(tl.get("col") or 0))), max(0, int(float(tl.get("row") or 0)))
        ws.add_image(img, f"{get_column_letter(col + 1)}{row + 1}")
    except Exception:
        return  # gambar gagal tidak boleh menggagalkan seluruh file


def _conditional(ws, cf: dict[str, Any]) -> None:
    from openpyxl.formatting.rule import CellIsRule, FormulaRule
    ref = cf.get("ref")
    for rule in cf.get("rules") or []:
        st = rule.get("style") or {}
        font, fill = _font(st.get("font")), _fill(st.get("fill"))
        kw = {k: v for k, v in (("font", font), ("fill", fill)) if v is not None}
        try:
            if rule.get("type") == "expression" and rule.get("formulae"):
                ws.conditional_formatting.add(ref, FormulaRule(formula=[str(rule["formulae"][0])], **kw))
            elif rule.get("type") == "cellIs" and rule.get("formulae"):
                op = {"equal": "equal", "greaterThan": "greaterThan", "lessThan": "lessThan", "between": "between",
                      "notEqual": "notEqual"}.get(rule.get("operator"), "equal")
                ws.conditional_formatting.add(ref, CellIsRule(operator=op, formula=[str(x) for x in rule["formulae"]], **kw))
        except Exception:
            continue
