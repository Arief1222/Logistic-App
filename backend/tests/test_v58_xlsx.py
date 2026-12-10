"""V58 — Excel dibuat & dibaca di server untuk modul GW & SCM."""
import io

from openpyxl import Workbook, load_workbook


def test_xlsx_read_build_roundtrip(api):
    o = api.owner(); h = api.h(o)
    wb = Workbook(); ws = wb.active; ws.title = "Absen"
    ws.append(["Nama", "Tgl", "Hadir"]); ws.append(["Andi", __import__("datetime").date(2026, 11, 3), 1]); ws.append(["Budi", None, True])
    buf = io.BytesIO(); wb.save(buf)
    r = api.c.post("/api/v1/xlsx/read?name=a.xlsx", headers=h, content=buf.getvalue())
    assert r.status_code == 200, r.text
    sh = r.json()["Sheets"]["Absen"]
    assert sh["A2"]["v"] == "Andi" and sh["B2"]["v"] == 46329 and sh["C3"]["t"] == "b" and sh["!ref"] == "A1:C3"
    rows = api.c.post("/api/v1/xlsx/read?name=a.xlsx&mode=rows", headers=h, content=buf.getvalue()).json()["rows"]
    assert rows[1] == {"sheet": "Absen", "n": 2, "cells": ["Andi", 46329, 1]} and rows[2]["cells"] == ["Budi", "", "TRUE"]
    csvr = api.c.post("/api/v1/xlsx/read?name=a.csv", headers=h, content="Nama;Jam\nAndi;07:00\n".encode()).json()
    assert csvr["Sheets"]["Sheet1"]["B2"]["v"] == "07:00"
    # SheetJS (SCM)
    book = {"SheetNames": ["Gaji"], "Sheets": {"Gaji": {"!ref": "A1:B2", "A1": {"v": "Nama", "t": "s", "s": {"font": {"bold": True}, "fill": {"patternType": "solid", "fgColor": {"rgb": "D9D9D9"}}}},
             "B1": {"v": 1000, "t": "n", "z": "#,##0"}, "B2": {"t": "n", "f": "B1*2", "v": 2000}, "!merges": [{"s": {"r": 1, "c": 0}, "e": {"r": 1, "c": 0}}], "!cols": [{"wch": 30}]}}}
    x = api.c.post("/api/v1/xlsx/build", headers=h, json={"kind": "sheetjs", "book": book})
    assert x.status_code == 200 and x.content[:2] == b"PK"
    ws2 = load_workbook(io.BytesIO(x.content))["Gaji"]
    assert ws2["A1"].font.bold and ws2["B1"].number_format == "#,##0" and ws2["B2"].value == "=B1*2" and ws2.column_dimensions["A"].width == 30
    # nilai hasil rumus ikut tersimpan (pratinjau & impor balik tanpa dibuka di Excel dulu)
    assert load_workbook(io.BytesIO(x.content), data_only=True)["Gaji"]["B2"].value == 2000
    back = api.c.post("/api/v1/xlsx/read?name=g.xlsx", headers=h, content=x.content).json()["Sheets"]["Gaji"]
    assert back["B2"]["v"] == 2000
    # ExcelJS-lite (GW)
    gw = {"sheets": [{"name": "Rekap", "cells": {"A1": {"value": "Judul", "font": {"bold": True, "color": {"argb": "FFFFFFFF"}}, "fill": {"type": "pattern", "pattern": "solid", "fgColor": {"argb": "FF173D68"}}},
                                                  "B2": {"value": {"formula": "SUM(B3:B4)", "result": 7}}, "B5": {"value": {"formula": "A1", "result": "Judul"}}, "C2": {"value": {"date": "2026-11-03T00:00:00.000Z"}, "numFmt": "dd/mm/yyyy"}},
                      "merges": ["A1:C1"], "cols": {"1": {"width": 25}}, "rows": {"1": {"height": 30}}, "views": [{"state": "frozen", "xSplit": 1, "ySplit": 1}],
                      "pageSetup": {"orientation": "landscape", "fitToPage": True, "fitToWidth": 1, "fitToHeight": 0}}]}
    y = api.c.post("/api/v1/xlsx/build", headers=h, json={"kind": "exceljs", "book": gw})
    ws3 = load_workbook(io.BytesIO(y.content))["Rekap"]
    wv3 = load_workbook(io.BytesIO(y.content), data_only=True)["Rekap"]
    assert wv3["B2"].value == 7 and wv3["B5"].value == "Judul"
    assert ws3["A1"].font.bold and ws3["B2"].value == "=SUM(B3:B4)" and ws3.freeze_panes == "B2" and "A1:C1" in ws3.merged_cells
    _, t = api.user(o, "bpjsuser", "bpjs")
    assert api.c.post("/api/v1/xlsx/build", headers=api.h(t), json={"book": {}}).status_code == 403
