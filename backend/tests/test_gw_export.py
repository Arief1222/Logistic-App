"""Tes mandiri untuk gw_export (tanpa FastAPI/DB).  Jalankan:  python backend/tests/test_gw_export.py"""
import io
import sys
from datetime import datetime
from pathlib import Path

from openpyxl import load_workbook

from app.domains.gateway import attendance_export as g

assert [g.shift_from_hour(x) for x in ("06:30", "07:15", "18:24", "19:00", "04:00", "15:59", "16:00", "03:59")] == list("AABBAABB")
assert g.shift_from_hour("") is None and g.shift_from_hour("abc") is None          # tidak menebak
assert g.shift_from_config("PHL PAGI", []) == ("A", "PAGI") and g.shift_from_config("PHL MALAM", []) == ("B", "MALAM")
assert g.shift_from_config("", ["PAGI", "MALAM"]) is None and g.shift_from_config("SIANG", ["SIANG"]) == ("SIANG", "SIANG")

P = [{"nama": "PAGI", "site": "PAGI", "bulan": "2026-12", "prefix": "x_pagi_"},
     {"nama": "MALAM", "site": "MALAM", "bulan": "2026-12", "prefix": "x_"},
     {"nama": "REG", "site": "", "bulan": "2026-12", "prefix": "x__"}]
N1, N2 = "3500000000000001", "3500000000000002"
docs = {("x_pagi_", "2026-12"): {"days": {"01": [[N1, "", "P"]]}},
        ("x_", "2026-12"): {"days": {"01": [[N1, "", "P"]]}},
        ("x__", "2026-12"): {"days": {"01": [[N2, "18:24", "R"]], "02": [[N2, "", "R"]]}}}
data, st = g.build_gw_workbook(gw_code="X", gw_name="GW X", gw_shifts=["PAGI", "MALAM"], projects=P, docs=docs, masters={},
                               central={N1: "ANI"}, months=["2026-12"], date_from=None, date_to=None,
                               generated_at=datetime(2026, 12, 3, 10, 0), generated_by="uji")
wb = load_workbook(io.BytesIO(data))
assert wb.sheetnames[1:3] == ["REGULER 2026-12", "PHL 2026-12"], wb.sheetnames   # PHL & Reguler terpisah
rd = lambda ws: {ws.cell(r, 2).value: [ws.cell(r, 6 + i).value for i in range(2)] for r in range(8, ws.max_row) if ws.cell(r, 2).value}
assert rd(wb["PHL 2026-12"]) == {N1: ["A/B", None]} and rd(wb["REGULER 2026-12"]) == {N2: ["B", "?"]}
try:
    g.build_gw_workbook(gw_code="X", gw_name="GW X", gw_shifts=[], projects=P, docs={}, masters={}, central={}, months=["2026-12"],
                        date_from=None, date_to=None, generated_at=datetime.now(), generated_by="")
    raise SystemExit("seharusnya NoAttendanceData")
except g.NoAttendanceData:
    pass


# Absensi aktif disimpan dalam shard harian absen_d, bukan hanya dokumen bulanan.
import json
import sqlite3

db = sqlite3.connect(":memory:")
db.row_factory = sqlite3.Row
db.execute("CREATE TABLE module_store (module TEXT, doc_id TEXT, payload_json TEXT)")
def put(doc_id, payload):
    db.execute("INSERT INTO module_store VALUES ('absensi', ?, ?)", (doc_id, json.dumps(payload)))
put("sea_absen--2026-12", {"days": {"01": [["LEGACY", "08:00", "R"]]}, "ov": {}})
put("sea_absen_d--2026-12-02", {"e": [[N1, "08:15", "R"]]})
put("sea_absen_d--2026-12-03", {"e": [[N2, "19:20", "P"]]})
put("sea_absen_d--2026-12-04", {"e": []})
loaded = g.load_attendance_doc(db, "sea_", "2026-12")
assert loaded["days"]["01"] == [["LEGACY", "08:00", "R"]]
assert loaded["days"]["02"] == [[N1, "08:15", "R"]]
assert loaded["days"]["03"] == [[N2, "19:20", "P"]]
assert "04" not in loaded["days"]

# REGULER wajib mengikuti jam IN, meskipun konfigurasi site proyek berlawanan.
P_REG_CFG = [{"nama": "REG PAGI", "site": "PAGI", "bulan": "2026-12", "prefix": "r_pagi_"},
             {"nama": "REG MALAM", "site": "MALAM", "bulan": "2026-12", "prefix": "r_malam_"}]
docs_reg_cfg = {("r_pagi_", "2026-12"): {"days": {"01": [[N1, "19:10", "R"]]}},
                ("r_malam_", "2026-12"): {"days": {"01": [[N2, "07:05", "R"]]}}}
records, _ = g.collect_records(P_REG_CFG, docs_reg_cfg, {}, ["PAGI", "MALAM"], ["2026-12"], None, None)
assert {(r["nik"], r["code"], r["basis"]) for r in records} == {(N1, "B", "Jam masuk (IN)"), (N2, "A", "Jam masuk (IN)")}
# IN kosong pada REGULER tidak boleh ditebak dari konfigurasi proyek.
records, _ = g.collect_records([P_REG_CFG[0]], {("r_pagi_", "2026-12"): {"days": {"01": [[N1, "", "R"]]}}}, {}, [], ["2026-12"], None, None)
assert records[0]["code"] == "?"

print("OK — semua tes gw_export lulus")
