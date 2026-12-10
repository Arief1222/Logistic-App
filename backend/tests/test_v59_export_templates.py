"""V59 Bagian B — template ekspor absensi (renderer generik)."""
from __future__ import annotations

import io
import sys
from datetime import datetime
from pathlib import Path

import pytest
from openpyxl import load_workbook

sys.path.insert(0, str(Path(__file__).resolve().parent))

from v58_ref import gw_export_v58 as OLD  # noqa: E402
from xlsx_compare import diff  # noqa: E402

from app.domains.export_templates import render as R  # noqa: E402
from app.domains.gateway import attendance_export as G  # noqa: E402

N = [f"35000000000000{i:02d}" for i in range(1, 12)]
NOW = datetime(2026, 12, 3, 10, 0)


def _dataset():
    P = [{"nama": "Gateway SUB PAGI", "site": "PAGI", "bulan": "2026-11", "prefix": "sub_pagi_"},
         {"nama": "Gateway SUB MALAM", "site": "MALAM", "bulan": "2026-11", "prefix": "sub_"},
         {"nama": "REGULER", "site": "", "bulan": "2026-11", "prefix": "reg_"},
         {"nama": "SIANG", "site": "SIANG", "bulan": "2026-11", "prefix": "siang_"},
         {"nama": "REGULER DES", "site": "", "bulan": "2026-12", "prefix": "reg_"}]
    docs = {
        ("sub_pagi_", "2026-11"): {"days": {"01": [[N[0], "", "P"], [N[1], "06:00", "P"]], "02": [[N[0], "05:10", "P"]],
                                            "30": [[N[2], "07:00", "K"]]}, "ov": {f"{N[1]}|01": "I"}},
        ("sub_", "2026-11"): {"days": {"01": [[N[0], "", "P"]], "15": [[N[3], "20:00", "P"]], "16": [[N[3], "06:00", "P"]]}},
        ("reg_", "2026-11"): {"days": {"01": [[N[4], "07:59", "R"], [N[5], "", "R"]], "02": [[N[4], "19:00", "R"]],
                                       "29": [[N[6], "abc", "R"]], "30": [[N[7], "03:00", "R"]]}},
        ("siang_", "2026-11"): {"days": {"03": [[N[8], "11:00", "P"]]}},
        ("reg_", "2026-12"): {"days": {"01": [[N[4], "08:00", "R"]], "31": [[N[9], "22:00", "R"]]}},
    }
    masters = {"sub_pagi_": [{"nik": N[0], "nama": "ANI", "doj": "2026-01-05", "catatan": "sortir", "tipe": "P"},
                             {"nik": N[2], "nama": "KERNET BUDI", "doj": "05/02/2025", "tipe": "K"}],
               "reg_": [{"nik": N[4], "nama": "CICI", "doj": "2025-10-01", "catatan": "admin"},
                        {"nik": N[5], "nama": "DODI", "doj": "", "catatan": ""}]}
    central = {N[0]: "ANI SUSANTI", N[2]: "BUDI", N[4]: "CICI", N[5]: "", N[7]: "EKO", N[9]: "FAJAR"}
    return P, docs, masters, central


@pytest.mark.parametrize("case", ["bulan", "rentang", "satu_proyek", "tanpa_shift", "shift_lain"])
def test_bawaan_v58_identik_dengan_ekspor_lama(case):
    P, docs, masters, central = _dataset()
    kw = dict(gw_code="SUB", gw_name="Gateway SUB", gw_shifts=["PAGI", "MALAM"], projects=P, docs=docs, masters=masters,
              central=central, months=["2026-11"], date_from=None, date_to=None, generated_at=NOW, generated_by="uji")
    if case == "rentang":
        kw.update(months=["2026-11", "2026-12"], date_from="2026-11-02", date_to="2026-12-31")
    elif case == "satu_proyek":
        kw.update(projects=[P[2]])
    elif case == "shift_lain":
        kw.update(gw_shifts=["PAGI", "MALAM", "SIANG"])
    elif case == "tanpa_shift":
        kw.update(gw_shifts=[], gw_code="SEA", gw_name="Gateway SEA")
    old, old_stats = OLD.build_gw_workbook(**kw)
    new, new_stats = G.build_gw_workbook(**kw)
    assert diff(old, new) == []
    if case == "shift_lain":
        assert "SHIFT LAIN" in load_workbook(io.BytesIO(new)).sheetnames
    for k in ("sheets", "sheet_names", "periksa"):
        new_stats.pop(k)
    assert new_stats == old_stats


def test_bawaan_v58_tanpa_data():
    P, _, masters, central = _dataset()
    with pytest.raises(G.NoAttendanceData):
        G.build_gw_workbook(gw_code="SUB", gw_name="Gateway SUB", gw_shifts=[], projects=P, docs={}, masters=masters,
                            central=central, months=["2026-11"], date_from=None, date_to=None, generated_at=NOW, generated_by="")


# ---------------------------------------------------------------- 17/24 skema & validasi
import copy  # noqa: E402

from app.domains.export_templates import schema as S  # noqa: E402


def test_bawaan_v58_lolos_validasi_dan_tetap_identik():
    norm = S.validate_definition(R.builtin_v58())
    assert S.validate_definition(norm) == norm  # idempoten
    P, docs, masters, central = _dataset()
    kw = dict(gw_code="SUB", gw_name="Gateway SUB", gw_shifts=["PAGI", "MALAM", "SIANG"], projects=P, docs=docs, masters=masters,
              central=central, months=["2026-11"], date_from=None, date_to=None, generated_at=NOW, generated_by="uji")
    old, _ = OLD.build_gw_workbook(**kw)
    new, _ = G.build_gw_workbook(definition=norm, **kw)
    assert diff(old, new) == []


def _broken(mut):
    d = R.builtin_v58()
    mut(d)
    with pytest.raises(S.TemplateInvalid) as e:
        S.validate_definition(d)
    return " | ".join(e.value.errors)


@pytest.mark.parametrize("mut,pesan", [
    (lambda d: d.update(sheets=[]), "minimal satu sheet"),
    (lambda d: d["sheets"].pop(1), "Tabel absensi"),
    (lambda d: d["sheets"][1].update(jenis="grafik"), "pilihan tidak dikenal"),
    (lambda d: d["sheets"][1]["judul"][0].update(teks="=HYPERLINK(\"http://x\")"), "tidak boleh diawali"),
    (lambda d: d["sheets"][1]["judul"][0].update(teks="Absen {rahasia}"), "variabel {rahasia} tidak dikenal"),
    (lambda d: d["sheets"][1].update(nama_sheet="A/B:{ym}"), "karakter"),
    (lambda d: d["sheets"][1]["kolom_identitas"].append({"kunci": "GAJI"}), "kolom identitas"),
    (lambda d: d["sheets"][1]["kolom_identitas"].append({"kunci": "NIK"}), "lebih dari sekali"),
    (lambda d: d["sheets"][1]["kolom_tanggal"].update(mode="acak"), "mode isi tanggal"),
    (lambda d: d["sheets"][1]["kolom_tanggal"].update(peta_kode={"jenis": "rentang_jam", "rentang": [{"kode": "P", "dari": "25:00", "sampai": "07:00"}]}), "JJ:MM"),
    (lambda d: d["sheets"][1]["kolom_tanggal"].update(peta_kode={"jenis": "rentang_jam", "rentang": [{"kode": "P", "dari": "01:00", "sampai": "02:00"}, {"kode": "P", "dari": "03:00", "sampai": "04:00"}]}), "dua kali"),
    (lambda d: d["sheets"][1]["kolom_tanggal"]["peta_kode"].update(kode_tidak_pasti="A/B"), "tidak boleh memuat"),
    (lambda d: d["sheets"][1]["kolom_nilai"].update(aktif=True, tarif_per_hari=-5), "harus antara"),
    (lambda d: d["sheets"][1]["rekap_bawah"]["total_lembur"].update(aktif=True, sheet="tidakada"), "bukan sheet lembur"),
    (lambda d: d["gaya"].update(warna_header="hijau"), "hex"),
    (lambda d: d["gaya"]["cetak"].update(kertas=99), "Cetak › kertas"),
    (lambda d: d.update(rahasia=1), "bagian tidak dikenal"),
    (lambda d: d["sheets"][1].update(id="matriks") or d["sheets"][2].update(id="matriks"), "lebih dari sekali"),
    (lambda d: d["sheets"][1]["filter"].update(tipe=["MAGANG"]), "filter tipe"),
    (lambda d: d.update(keterangan="x" * 70000), "terlalu besar"),
])
def test_validasi_menolak_template_rusak(mut, pesan):
    assert pesan in _broken(mut)


def test_validasi_menolak_bukan_objek():
    with pytest.raises(S.TemplateInvalid):
        S.validate_definition([1, 2])


def test_validasi_mengisi_nilai_bawaan():
    d = S.validate_definition({"sheets": [{"jenis": "matriks"}]})
    m = d["sheets"][0]
    assert m["kolom_tanggal"]["mode"] == "kode_shift" and m["kolom_tanggal"]["jumlah"] == "bulan"
    assert d["sheet_periksa"] is True and d["pencocokan"]["doj_dari_master_data"] is True
    assert S.describe()["kolom_identitas"]["NO_REKENING"]["disamarkan"] is True


# ---------------------------------------------------------------- 18/24 preset Madiun & Malang
import shutil  # noqa: E402
import subprocess  # noqa: E402
import tempfile  # noqa: E402

from app.domains.export_templates import presets as PR  # noqa: E402

M1, M2, M3, M4 = "3519070806930001", "3519070112060002", "3519070702060001", "3577012501020003"


def _nov(month="2026-11"):
    P = [{"nama": "J&T MDN REGULER", "site": "", "bulan": month, "prefix": "mdn_"},
         {"nama": "J&T MDN PHL", "site": "", "bulan": month, "prefix": "mdn_phl_"}]
    docs = {("mdn_", month): {"days": {"01": [[M1, "06:30", "R"], [M2, "18:40", "R"]],
                                       "02": [[M1, "06:45", "R"], [M1, "18:50", "R"]],
                                       "30" if month != "2026-02" else "28": [[M2, "", "R"]]},
                              "out": {"01": {f"{M1}|R": "21:10"}, "02": {f"{M1}|R": "19:05"}}},
            ("mdn_phl_", month): {"days": {"01": [[M3, "07:00", "P"], ["Krisdianto", "19:00", "P"], ["Orang Asing", "07:00", "P"]],
                                           "03": [[M4, "19:00", "P"]]}}}
    masters = {"mdn_": [{"nik": M1, "nama": "HERMAWAN", "catatan": "PROCESSING"}, {"nik": M2, "nama": "RAHMAD", "catatan": "PROCESSING"}],
               "mdn_phl_": [{"nik": M3, "nama": "IRSYAD", "catatan": "PHL CARGO", "tipe": "P"}]}
    central = {M1: {"nama": "HERMAWAN", "doj": "2024-08-01", "no_rekening": "1234567890"}, M2: {"nama": "RAHMAD DWI SAHPUTRA", "doj": "2025-01-02"},
               M3: {"nama": "IRSYAD DWI APRIARDI"}, "3519000000000009": {"nama": "KRISDIANTO"}}
    return P, docs, masters, central


def _build(key, month="2026-11", **extra):
    P, docs, masters, central = _nov(month)
    defn = S.validate_definition(PR.preset(key)["definition"])
    body, stats = G.build_gw_workbook(gw_code="MDN", gw_name="Gateway MDN", gw_shifts=[], projects=P, docs=docs, masters=masters,
                                      central=central, months=[month], date_from=None, date_to=None, generated_at=NOW,
                                      generated_by="uji", definition=defn, aliases={R.name_key("Krisdianto"): "3519000000000009"}, **extra)
    return load_workbook(io.BytesIO(body)), body


def _recalc(body: bytes) -> "object":
    if not shutil.which("soffice"):
        pytest.skip("LibreOffice tidak tersedia")
    with tempfile.TemporaryDirectory() as d:
        src = Path(d) / "in.xlsx"
        src.write_bytes(body)
        out = Path(d) / "out"
        subprocess.run(["soffice", "--headless", "--calc", "--convert-to", "xlsx", "--outdir", str(out), str(src)],
                       check=True, capture_output=True, timeout=120, env={**__import__("os").environ, "HOME": d})
        return load_workbook(out / "in.xlsx", data_only=True)


def _formulas(wb):
    for ws in wb.worksheets:
        for row in ws.iter_rows():
            for c in row:
                if isinstance(c.value, str) and c.value.startswith("="):
                    yield ws.title, c.coordinate, c.value


def test_preset_madiun_struktur():
    wb, body = _build("gateway_madiun")
    assert wb.sheetnames == ["PROCESSING MDN", "PHL MDN", "LEMBUR MDN", "PERIKSA"]
    ws = wb["PROCESSING MDN"]
    assert ws["A1"].value == "ABSENSI KARYAWAN REGULER J&T MDN NOVEMBER 2026"
    assert [ws.cell(5, c).value for c in range(1, 6)] == ["NO", "NIK", "NAMA", "DOJ", "DIVISI"]
    assert [ws.cell(6, 5 + d).value for d in range(1, 31)] == list(range(1, 31))
    assert ws.cell(6, 36).value == "TOTAL HADIR" or ws.cell(5, 36).value == "TOTAL HADIR"
    assert ws.cell(7, 6).value == "MN" and ws.cell(7, 7).value == "SN" and ws.cell(7, 35).value == "SN"  # 1 & 30 Nov 2026
    rows = {ws.cell(r, 2).value: r for r in range(8, ws.max_row + 1) if ws.cell(r, 2).value}
    assert ws.cell(rows[M1], 6).value == "A" and ws.cell(rows[M1], 7).value == "A/B"
    assert ws.cell(rows[M2], 6).value == "B" and ws.cell(rows[M2], 35).value == "?"
    assert ws.cell(rows[M1], 4).value.strftime("%Y-%m-%d") == "2024-08-01"  # DOJ langsung dari Master Data
    f = ws.cell(rows[M1], 36).value
    assert f.startswith('=COUNTIF(F') and '"~?"' in f and '"*/*")*2' in f
    assert ws["A4"].value == "TOTAL" and ws.cell(4, 36).value.startswith("=SUM(AJ")
    all_f = list(_formulas(wb))
    assert not any("XLOOKUP" in x[2].upper() or "#REF" in x[2] for x in all_f)
    lem = [x for x in all_f if "LEMBUR MDN" in x[2]]
    assert lem and all(x[0] == "PROCESSING MDN" for x in lem)
    lw = wb["LEMBUR MDN"]
    lrow = next(r for r in range(8, lw.max_row + 1) if lw.cell(r, 2).value == M1)
    assert lw.cell(lrow, 5).value == 2 and lw.cell(lrow, 6).value is None  # 21:10 → 2 jam; 19:05 → 0
    phl = wb["PHL MDN"]
    names = {phl.cell(r, 3).value: phl.cell(r, 2).value for r in range(8, phl.max_row + 1) if phl.cell(r, 3).value}
    assert names["KRISDIANTO"] == "3519000000000009"            # padanan nama → NIK Master Data
    assert names["Orang Asing"] in ("", None)                     # tidak cocok: tetap muncul, NIK kosong
    per = wb["PERIKSA"]
    issues = " ".join(str(per.cell(r, 5).value) for r in range(2, per.max_row + 1))
    assert "Tanpa NIK" in issues and "NIK tidak ditemukan" in issues


def test_preset_madiun_rekalkulasi_libreoffice():
    _, body = _build("gateway_madiun")
    wb = _recalc(body)
    for ws in wb.worksheets:
        for row in ws.iter_rows():
            for c in row:
                assert not (isinstance(c.value, str) and c.value.startswith("#")), (ws.title, c.coordinate, c.value)
    ws = wb["PROCESSING MDN"]
    rows = {ws.cell(r, 2).value: r for r in range(8, ws.max_row + 1) if ws.cell(r, 2).value}
    assert ws.cell(rows[M1], 36).value == 3    # A + A/B (dihitung 2)
    assert ws.cell(rows[M2], 36).value == 2    # B + ?
    assert ws.cell(4, 36).value == 5
    tot_row = next(r for r in range(8, ws.max_row + 1) if ws.cell(r, 1).value == "TOTAL KEHADIRAN")
    assert ws.cell(tot_row, 6).value == 2 and ws.cell(tot_row, 7).value == 1
    lem_row = next(r for r in range(8, ws.max_row + 1) if ws.cell(r, 1).value == "TOTAL LEMBUR")
    assert ws.cell(lem_row, 6).value == 2


def test_preset_malang_hadir_h_dan_rekap_kode():
    wb, body = _build("gateway_malang")
    assert wb.sheetnames == ["PROCESSING MLG", "PHL MLG", "LEMBUR MLG", "PERIKSA"]
    ws = wb["PHL MLG"]
    assert ws["A1"].value == "ABSENSI KARYAWAN PHL J&T MLG NOVEMBER 2026"
    rows = {ws.cell(r, 3).value: r for r in range(8, ws.max_row + 1) if ws.cell(r, 3).value}
    assert ws.cell(rows["IRSYAD DWI APRIARDI"], 5).value == "H"
    labels = [ws.cell(r, 1).value for r in range(8, ws.max_row + 1)]
    for lbl in ("TOTAL KEHADIRAN", "SHIFT TRANSISI", "SHIFT A", "SHIFT B", "SHIFT MIDDLE A", "SHIFT MIDDLE B"):
        assert lbl in labels
    r_h = 8 + labels.index("SHIFT A")
    last = 8 + labels.index("TOTAL KEHADIRAN") - 1
    assert ws.cell(r_h, 5).value == f'=COUNTIF(E8:E{last},"H")'
    rc = _recalc(body)["PHL MLG"]
    assert rc.cell(r_h, 5).value == 3
    assert rc.cell(rows["IRSYAD DWI APRIARDI"], 35).value == 1  # TOTAL HADIR PHL = COUNTIF "H"


@pytest.mark.parametrize("month,ndays", [("2026-02", 28), ("2028-02", 29), ("2026-12", 31)])
def test_preset_jumlah_hari(month, ndays):
    wb, _ = _build("gateway_madiun", month=month)
    ws = wb["PROCESSING MDN"]
    assert [ws.cell(6, 5 + d).value for d in range(1, ndays + 1)] == list(range(1, ndays + 1))
    assert ws.cell(5, 6 + ndays).value == "TOTAL HADIR"
    assert month[:4] in ws["A1"].value


def test_preset_tanpa_jam_out_tidak_membuat_sheet_lembur():
    P, docs, masters, central = _nov()
    for d in docs.values():
        d.pop("out", None)
    defn = S.validate_definition(PR.preset("gateway_madiun")["definition"])
    body, _ = G.build_gw_workbook(gw_code="MDN", gw_name="Gateway MDN", gw_shifts=[], projects=P, docs=docs, masters=masters,
                                  central=central, months=["2026-11"], date_from=None, date_to=None, generated_at=NOW,
                                  generated_by="uji", definition=defn)
    wb = load_workbook(io.BytesIO(body))
    assert "LEMBUR MDN" not in wb.sheetnames
    assert not any("LEMBUR" in f for _, _, f in _formulas(wb))


def test_rentang_lintas_bulan_satu_sheet_per_bulan():
    P, docs, masters, central = _nov()
    P2, docs2, _, _ = _nov("2026-12")
    defn = S.validate_definition(PR.preset("gateway_madiun")["definition"])
    body, _ = G.build_gw_workbook(gw_code="MDN", gw_name="Gateway MDN", gw_shifts=[], projects=P + P2, docs={**docs, **docs2},
                                  masters=masters, central=central, months=["2026-11", "2026-12"], date_from="2026-11-02",
                                  date_to="2026-12-01", generated_at=NOW, generated_by="uji", definition=defn)
    wb = load_workbook(io.BytesIO(body))
    assert "PROCESSING MDN" in wb.sheetnames and "PROCESSING MDN (2)" in wb.sheetnames
    assert "DESEMBER 2026" in wb["PROCESSING MDN (2)"]["A1"].value
    ws = wb["PROCESSING MDN"]
    rows = {ws.cell(r, 2).value: r for r in range(8, ws.max_row + 1) if ws.cell(r, 2).value}
    assert ws.cell(rows[M1], 6).value is None and ws.cell(rows[M1], 7).value == "A/B"  # 1 Nov di luar rentang


def test_lembur_hours():
    assert R.lembur_hours({"code": "A", "jam_out": "21:10"}, {}) == 2.0
    assert R.lembur_hours({"code": "A", "jam_out": "19:59"}, {}) == 0.0
    assert R.lembur_hours({"code": "A", "jam_out": "19:45"}, {"pembulatan": "setengah_jam", "minimal_menit": 30}) == 0.5
    assert R.lembur_hours({"code": "B", "jam_out": "09:00"}, {}) == 2.0
    assert R.lembur_hours({"code": "A", "jam_out": "17:00"}, {}) == 0.0
    assert R.lembur_hours({"code": "A", "jam_out": "-"}, {}) is None


# ---------------------------------------------------------------- 19/24 renderer SCM
from app.domains.export_templates import scm_export as X  # noqa: E402


def _scm_projects():
    e1 = {"n": "Siti", "nik": M1, "div": "PROCESSING", "a": {"2026-11-01": "H", "2026-11-02": "I", "2026-11-03": "H"}, "q": {"2026-11-03": 1}}
    e2 = {"n": "Tono", "div": "PHL", "a": {"2026-11-01": "H", "2026-10-31": "H", "2026-11-02": "A"}}
    return {"p1": {"name": "BYD", "start": "2026-10-26", "end": "2026-11-25", "emps": [e1, e2]}}


def test_scm_bawaan_status_dan_total():
    defn = S.validate_definition(X.BUILTIN_SCM)
    body, stats = X.build_scm_workbook(projects=_scm_projects(), central={M1: {"nama": "SITI AMINAH"}}, date_from="2026-11-01",
                                       date_to="2026-11-30", definition=defn, generated_at=NOW, generated_by="uji")
    wb = load_workbook(io.BytesIO(body))
    assert wb.sheetnames == ["BYD 2026-11", "RINCIAN", "PERIKSA"]
    ws = wb["BYD 2026-11"]
    assert ws["A1"].value == "ABSENSI KARYAWAN BYD — NOVEMBER 2026"
    rows = {ws.cell(r, 3).value: r for r in range(8, ws.max_row + 1) if ws.cell(r, 3).value}
    r1 = rows["SITI AMINAH"]
    assert [ws.cell(r1, 4 + d).value for d in (1, 2, 3)] == ["H", "I", "H"]
    assert ws.cell(rows["Tono"], 6).value == "A" and ws.cell(rows["Tono"], 2).value in ("", None)
    tot = ws.cell(r1, 4 + 30 + 1).value
    assert tot == f'=COUNTIF(E{r1}:AH{r1},"H")'
    rc = _recalc(body)["BYD 2026-11"]
    assert rc.cell(r1, 35).value == 2 and rc.cell(r1, 36).value == 1  # hadir 2, izin 1
    per = wb["PERIKSA"]
    issues = " ".join(str(per.cell(r, 5).value) for r in range(2, per.max_row + 1))
    assert "perlu diperiksa" in issues and "Tanpa NIK" in issues
    assert stats["records"] == 5


def test_scm_tanpa_data():
    with pytest.raises(R.NoAttendanceData):
        X.build_scm_workbook(projects=_scm_projects(), central={}, date_from="2027-01-01", date_to="2027-01-31",
                             definition=None, generated_at=NOW, generated_by="")
