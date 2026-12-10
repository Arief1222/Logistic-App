"""V59 — impor absensi harian Gateway (Laporan Kehadiran mesin & TANGGAL … SHIFT A/B). Data uji sintetis."""
from __future__ import annotations

import io
import os
import sys
from pathlib import Path

import pytest
from openpyxl import Workbook

from app.domains.gateway import daily_parser as D  # noqa: E402

N1, N2, N3, N4 = "3500000000000101", "3500000000000102", "3500000000000103", "3500000000000104"


def machine_xlsx(day: int, rows: list[tuple[str, str, str, str]]) -> bytes:
    wb = Workbook()
    ws = wb.active
    ws.append(["No", "Username", "ID Pegawai", "Nama", "Departemen", "Jabatan", "Total", None, None, None, "Desember"])
    ws.append([None] * 6 + ["H", "C", "I", "?", day])
    ws.append([None] * 10 + [" ", "In", "Out"])
    for i, (nik, nama, jin, jout) in enumerate(rows, start=1):
        ws.append([i, "'" + nik, int(nik), nama, "STAFF PROCESSING", "STAFF PROCESSING", 1, 0, 0, 0, "H", jin, jout])
    b = io.BytesIO()
    wb.save(b)
    return b.getvalue()


def phl_xlsx(day: int, shift: str, rows: list[tuple[str, str, object]], month: str = "DESEMBER 2026") -> bytes:
    wb = Workbook()
    ws = wb.active
    ws.append(["ABSENSI KARYAWAN"])
    ws.append([f"JNT CARGO MADIUN  PHL CARGO  SHIFT {shift} {'07.00-19.00' if shift == 'A' else '19.00-07.00'}"])
    ws.append([f"PERIODE {day:02d} {month}"])
    ws.append([])
    ws.append(["NO", "NIK KTP", "NAMA", "NOMOR HP", "JABATAN", "JENIS ABSEN", "NAMA REGULER", f"PERIODE {day:02d} {month}"])
    ws.append([None] * 7 + [day])
    ws.append([None] * 7 + ["SL"])
    ws.append([None] * 7 + ["in", "out"])
    for i, (nik, nama, hp) in enumerate(rows, start=1):
        ws.append([i, nik, nama, hp, "PHL CARGO ", "PHL", None, "M", "M" if shift == "A" else "-"])
    b = io.BytesIO()
    wb.save(b)
    return b.getvalue()


def test_parse_machine():
    r = D.parse(machine_xlsx(1, [(N1, "ANI", "06:30", "21:13"), (N2, "BUDI", "18:24", "-")]),
                "Laporan_Kehadiran_01-Desember-2026_sd_01-Desember-2026_20261201.xlsx")
    assert r["kind"] == "mesin" and r["dates"] == ["2026-12-01"]
    assert [(x["nik"], x["jam_in"], x["jam_out"], x["tipe"]) for x in r["rows"]] == [(N1, "06:30", "21:13", "R"), (N2, "18:24", "", "R")]


def test_parse_phl_shift():
    r = D.parse(phl_xlsx(2, "B", [(N3, "CICI", 85335143946.0), ("", "Tanpa Nik", "")]), "TANGGAL_2_Desember_2026_SHIFT_B.xlsx")
    assert r["kind"] == "phl_shift" and r["shift"] == "B" and r["dates"] == ["2026-12-02"]
    assert r["rows"][0]["jam_in"] == "19:00" and r["rows"][0]["hp"] == "085335143946" and r["rows"][0]["tipe"] == "P"
    assert r["rows"][1]["nik"] == ""


def test_parse_reject():
    with pytest.raises(D.DailyFileError):
        D.parse(b"bukan excel", "x.xlsx")
    wb = Workbook()
    wb.active.append(["apa", "ini"])
    b = io.BytesIO()
    wb.save(b)
    with pytest.raises(D.DailyFileError):
        D.parse(b.getvalue(), "x.xlsx")


@pytest.mark.skipif(not os.environ.get("GW_DAILY_SAMPLE_DIR"), reason="setel GW_DAILY_SAMPLE_DIR untuk uji manual file contoh")
def test_manual_sample_files():
    for f in Path(os.environ["GW_DAILY_SAMPLE_DIR"]).glob("*.xlsx"):
        if "REKAP" in f.name:
            continue
        r = D.parse(f.read_bytes(), f.name)
        assert r["rows"] and all(len(x["nik"]) == 16 for x in r["rows"])


# ------------------------------------------------------------------ endpoint
from conftest import Api, load_app  # noqa: E402
from test_v59_pkhl_zip import wait_job  # noqa: E402


@pytest.fixture()
def app(tmp_path, monkeypatch):
    main, client = load_app(tmp_path, monkeypatch)
    api = Api(main, client)
    tok = api.owner()
    h = api.h(tok)
    cfg = {"list": [{"id": "p1", "gw": "MDN", "nama": "J&T MDN", "site": "", "bulan": "2026-12"}]}
    assert api.c.put("/api/v1/shelter/module-store/absensi/config--proyekgw", headers=h, json={"data": cfg}).status_code == 200
    # data lama: N1 sudah tercatat 01 Des pagi dengan jam 06:00 (tidak boleh ditimpa)
    assert api.c.put("/api/v1/shelter/module-store/absensi/mdn__absen_d--2026-12-01", headers=h,
                     json={"data": {"e": [[N1, "06:00", "R"]]}}).status_code == 200
    assert api.c.put("/api/v1/shelter/module-store/absensi/mdn__master--all", headers=h,
                     json={"data": {"list": [{"nik": N1, "nama": "ANI LAMA", "hp": "", "tipe": "R", "doj": "2025-01-01", "catatan": "X"}], "n": 1}}).status_code == 200
    with main.db() as conn:
        for i, (nik, nama) in enumerate(((N1, "ANI"), (N4, "DEDI SUSANTO"))):
            conn.execute("""INSERT INTO employees(id, employee_name, company_name, normalized_name, normalized_company, is_active,
                            created_at, updated_at, nik, site_name, employment_type) VALUES(?,?,?,?,?,1,?,?,?,?,?)""",
                         (f"e{i}", nama, "PT SHELTER", nama.lower(), "pt shelter", "2026-01-01", "2026-01-01", nik, "GW MDN", "PHL"))
    return main, api, tok


def _preview(api, tok, files):
    r = api.c.post("/api/v1/gw/daily-import", headers=api.h(tok), data={"gw": "MDN"},
                   files=[("files", (n, b, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")) for n, b in files])
    assert r.status_code == 200, r.text
    st = wait_job(api, tok, r.json()["job_id"])
    assert st["status"] == "done", st
    return st["result"]


def _apply(api, tok, token, targets):
    r = api.c.post("/api/v1/gw/daily-import/apply", headers=api.h(tok), json={"token": token, "targets": targets})
    if r.status_code != 200:
        return r
    return wait_job(api, tok, r.json()["job_id"])


def test_impor_harian_pratinjau_lalu_terapkan(app):
    main, api, tok = app
    files = [("Laporan_Kehadiran_01-Desember-2026_sd_01-Desember-2026_20261201.xlsx",
              machine_xlsx(1, [(N1, "ANI", "06:30", "21:13"), (N2, "BUDI", "18:24", "-")])),
             ("TANGGAL_1_Desember_2026_SHIFT_A.xlsx", phl_xlsx(1, "A", [(N3, "CICI", "0812"), ("", "Dedi Susanto", ""), ("", "Siapa", "")]))]
    res = _preview(api, tok, files)
    assert res["counts"]["rows"] == 5 and res["counts"]["skip"] >= 1
    assert all("•" in r["nik"] or r["nik"] == "" for r in res["rows"])  # NIK disamarkan di pratinjau
    assert res["projects"] and res["projects"][0]["prefix"] == "mdn__"
    with main.db() as conn:  # belum ada yang berubah
        assert main.project_store.get(conn, "absensi", "mdn__absen_d--2026-12-01") == {"e": [[N1, "06:00", "R"]]}
    st = _apply(api, tok, res["token"], {"*": "mdn__"})
    assert st["status"] == "done", st
    out = st["result"]
    assert out["exists"] == 1 and out["added"] >= 2 and out["out_saved"] == 1
    with main.db() as conn:
        e = main.project_store.get(conn, "absensi", "mdn__absen_d--2026-12-01")["e"]
        assert e[0] == [N1, "06:00", "R"]                       # data lama tetap
        assert [N2, "18:24", "R"] in e and [N3, "07:00", "P"] in e
        assert main.project_store.get(conn, "absensi", "mdn__absen_out--2026-12-01") == {"o": {f"{N1}|R": "21:13"}}
        members = main._absensi_master_list(conn, "mdn__")
        assert main._raw_doc(conn, "mdn__master--all")["list"][0]["nama"] == "ANI LAMA"  # anggota lama tidak diubah
        assert {m["nik"] for m in members} >= {N1, N2, N3}
    # impor ulang → tidak menambah apa pun
    res2 = _preview(api, tok, files)
    st2 = _apply(api, tok, res2["token"], {"*": "mdn__"})
    assert st2["result"]["added"] == 0 and st2["result"]["out_saved"] == 0


def test_impor_harian_proyek_belum_ada(app):
    _, api, tok = app
    res = _preview(api, tok, [("TANGGAL_5.xlsx", phl_xlsx(5, "B", [(N3, "CICI", "")], month="JANUARI 2027"))])
    st = _apply(api, tok, res["token"], {"*": "mdn__"})
    assert st["status"] == "failed" and "belum dibuat" in st["message"]


def test_impor_harian_token_milik_orang_lain(app):
    main, api, tok = app
    res = _preview(api, tok, [("a.xlsx", machine_xlsx(1, [(N2, "BUDI", "07:00", "19:00")]))])
    r = api.c.post("/api/v1/gw/daily-import/apply", headers=api.h(tok), json={"token": "0" * 32, "targets": {"*": "mdn__"}})
    assert r.status_code in (404, 410)
    r = api.c.post("/api/v1/gw/daily-import/apply", headers=api.h(tok), json={"token": res["token"], "targets": {"*": "../x"}})
    assert r.status_code == 400
