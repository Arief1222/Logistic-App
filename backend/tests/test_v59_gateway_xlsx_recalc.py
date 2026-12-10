"""V59 (23/24) — Excel unduhan modul Gateway (format baku GW.html) dibangun server (xlsx_service) lalu dihitung ulang
LibreOffice: tidak boleh ada #REF!/#NAME?/#VALUE!/#DIV/0!.

Isi workbook diambil dari uji JS (tests/js/gateway_calc.test.js) dengan V59_XLSX_DUMP=<folder>. Tanpa folder/LibreOffice → dilewati.
    V59_XLSX_DUMP=/tmp/v59xl node --test tests/js/gateway_calc.test.js
    V59_XLSX_DUMP=/tmp/v59xl python -m pytest -q tests/test_v59_gateway_xlsx_recalc.py
"""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

import pytest
from openpyxl import load_workbook

DUMP = os.environ.get("V59_XLSX_DUMP", "")
FILES = sorted(Path(DUMP).glob("*.json")) if DUMP and Path(DUMP).is_dir() else []


@pytest.mark.skipif(not FILES or not shutil.which("soffice"), reason="setel V59_XLSX_DUMP (hasil uji JS) dan pasang LibreOffice")
@pytest.mark.parametrize("path", FILES, ids=[p.stem for p in FILES])
def test_rumus_excel_gateway_terhitung(path):
    from app.core import xlsx as xlsx_service
    payload = json.loads(path.read_text(encoding="utf-8"))
    body = xlsx_service.build_exceljs(payload["book"])
    with tempfile.TemporaryDirectory() as d:
        src = Path(d) / "in.xlsx"
        src.write_bytes(body)
        subprocess.run(["soffice", "--headless", "--calc", "--convert-to", "xlsx", "--outdir", f"{d}/o", str(src)],
                       check=True, capture_output=True, timeout=180, env={**os.environ, "HOME": d})
        wb = load_workbook(Path(d) / "o" / "in.xlsx", data_only=True)
    errors = [(ws.title, c.coordinate, c.value) for ws in wb.worksheets for row in ws.iter_rows() for c in row
              if isinstance(c.value, str) and c.value.strip().startswith("#") and c.value.strip().rstrip("!?").upper()
              in ("#REF", "#NAME", "#VALUE", "#DIV/0", "#N/A", "#NUM", "#NULL")]
    assert errors == [], errors[:10]
