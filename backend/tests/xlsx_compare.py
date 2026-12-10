"""Pembanding workbook .xlsx secara semantik (isi, rumus, format, gaya, gabungan sel, lebar, cetak).

Urutan registrasi gaya di styles.xml boleh berbeda; yang dibandingkan adalah gaya akhir tiap sel."""
from __future__ import annotations

import io
from typing import Any

from openpyxl import load_workbook


def _color(c: Any) -> Any:
    if c is None:
        return None
    return (c.type, c.rgb if c.type == "rgb" else c.value)


def _font(f) -> tuple:
    return (f.name, f.sz, bool(f.b), bool(f.i), _color(f.color))


def _fill(f) -> tuple:
    return (f.fill_type, _color(f.fgColor) if f.fill_type else None)


def _side(s) -> tuple:
    return (s.style, _color(s.color)) if s is not None else (None, None)


def _border(b) -> tuple:
    return tuple(_side(getattr(b, k)) for k in ("left", "right", "top", "bottom"))


def _align(a) -> tuple:
    return (a.horizontal, a.vertical, bool(a.wrap_text))


def signature(data: bytes) -> dict[str, Any]:
    wb = load_workbook(io.BytesIO(data))
    out: dict[str, Any] = {"sheets": wb.sheetnames}
    for ws in wb.worksheets:
        cells = {}
        for row in ws.iter_rows():
            for c in row:
                if c.value is None and not c.has_style:
                    continue
                cells[c.coordinate] = (c.value, c.number_format, _font(c.font), _fill(c.fill), _border(c.border), _align(c.alignment))
        ps = ws.page_setup
        out[ws.title] = {
            "cells": cells,
            "merged": sorted(str(m) for m in ws.merged_cells.ranges),
            "widths": {k: round(v.width or 0, 3) for k, v in ws.column_dimensions.items() if v.width},
            "heights": {k: v.height for k, v in ws.row_dimensions.items() if v.height},
            "freeze": ws.freeze_panes,
            "grid": ws.sheet_view.showGridLines,
            "print": (ps.orientation, ps.paperSize, ps.fitToWidth, ps.fitToHeight, ws.sheet_properties.pageSetUpPr.fitToPage
                      if ws.sheet_properties.pageSetUpPr else None, ws.print_title_rows, ws.print_area,
                      ws.page_margins.left, ws.page_margins.right, ws.oddFooter.center.text),
            "filter": ws.auto_filter.ref,
        }
    return out


def diff(a: bytes, b: bytes, limit: int = 20) -> list[str]:
    sa, sb = signature(a), signature(b)
    out: list[str] = []
    if sa["sheets"] != sb["sheets"]:
        return [f"urutan sheet: {sa['sheets']} != {sb['sheets']}"]
    for name in sa["sheets"]:
        x, y = sa[name], sb[name]
        for k in ("merged", "widths", "heights", "freeze", "grid", "print", "filter"):
            if x[k] != y[k]:
                out.append(f"{name}.{k}: {x[k]!r} != {y[k]!r}")
        for coord in sorted(set(x["cells"]) | set(y["cells"])):
            if x["cells"].get(coord) != y["cells"].get(coord):
                out.append(f"{name}!{coord}: {x['cells'].get(coord)!r} != {y['cells'].get(coord)!r}")
                if len(out) >= limit:
                    return out
    return out
