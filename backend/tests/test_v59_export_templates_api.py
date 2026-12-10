"""V59 Bagian B — endpoint Template Ekspor (CRUD, versi, default, pratinjau, ekspor job, padanan nama, izin, audit)."""
from __future__ import annotations

import io
import sys
from datetime import datetime
from pathlib import Path

import pytest
from openpyxl import load_workbook

sys.path.insert(0, str(Path(__file__).resolve().parent))
from conftest import Api, load_app  # noqa: E402
from test_v59_pkhl_zip import wait_job  # noqa: E402
from v58_ref import gw_export_v58 as OLD  # noqa: E402
from xlsx_compare import diff  # noqa: E402

N1, N2 = "3578000000000001", "3578000000000002"
MON = "2026-11"


@pytest.fixture()
def app(tmp_path, monkeypatch):
    main, client = load_app(tmp_path, monkeypatch)
    api = Api(main, client)
    tok = api.owner()
    h = api.h(tok)
    put = lambda doc, data: api.c.put(f"/api/v1/shelter/module-store/absensi/{doc}", headers=h, json={"data": data})  # noqa: E731
    assert put("config--proyekgw", {"list": [{"id": "a", "gw": "SUB", "nama": "SUB PAGI", "site": "PAGI", "bulan": MON},
                                             {"id": "b", "gw": "SUB", "nama": "SUB MALAM", "site": "MALAM", "bulan": MON}]}).status_code == 200
    assert put(f"sub_pagi_absen_d--{MON}-02", {"e": [[N1, "06:10", "P"], [N2, "07:00", "R"]]}).status_code == 200
    assert put(f"sub_absen_d--{MON}-02", {"e": [[N1, "19:00", "P"]]}).status_code == 200
    assert put("sub_pagi_master--all", {"list": [{"nik": N1, "nama": "ANI", "hp": "", "tipe": "P", "doj": "2026-01-01", "catatan": ""}], "n": 1}).status_code == 200
    return main, api, tok


def _ok(r):
    assert r.status_code == 200, r.text
    return r.json()


def test_seed_dan_default(app):
    _, api, tok = app
    gw = _ok(api.c.get("/api/v1/export-templates", headers=api.h(tok), params={"scope": "gw", "target": "SUB"}))
    names = {t["name"]: t for t in gw["items"]}
    assert {"Bawaan V58", "Gateway Madiun", "Gateway Malang"} <= set(names)
    assert gw["default_id"] == names["Bawaan V58"]["id"] and names["Bawaan V58"]["is_builtin"]
    scm = _ok(api.c.get("/api/v1/export-templates", headers=api.h(tok), params={"scope": "scm"}))
    assert [t["name"] for t in scm["items"]] == ["Bawaan SCM"]
    sch = _ok(api.c.get("/api/v1/export-templates/schema", headers=api.h(tok)))
    assert "kode_shift" in sch["mode_tanggal"] and sch["kolom_identitas"]["NO_REKENING"]["disamarkan"]


def test_endpoint_lama_identik_v58(app):
    main, api, tok = app
    r = api.c.get("/api/v1/shelter/gw/export-attendance.xlsx", headers=api.h(tok), params={"gw": "SUB", "month": MON})
    assert r.status_code == 200, r.text
    assert 'filename="ABSENSI-Gateway-SUB-2026-11.xlsx"' in r.headers["content-disposition"]
    P = [{"nama": "SUB PAGI", "site": "PAGI", "bulan": MON, "prefix": "sub_pagi_", "id": "a"},
         {"nama": "SUB MALAM", "site": "MALAM", "bulan": MON, "prefix": "sub_", "id": "b"}]
    with main.db() as conn:
        docs = {(p["prefix"], MON): main.gw_export.load_attendance_doc(conn, p["prefix"], MON) for p in P}
        masters = {p["prefix"]: main._absensi_master_list(conn, p["prefix"]) or [] for p in P}
    wb = load_workbook(io.BytesIO(r.content))
    gen = wb["PHL 2026-11"]["A3"].value.split("Dibuat: ")[1].split(" WIB")[0]
    old, _ = OLD.build_gw_workbook(gw_code="SUB", gw_name="Gateway SUB", gw_shifts=["PAGI", "MALAM"], projects=P, docs=docs,
                                   masters=masters, central={}, months=[MON], date_from=None, date_to=None,
                                   generated_at=datetime.strptime(gen, "%d/%m/%Y %H:%M"), generated_by="boss")
    assert diff(old, r.content) == []
    a = [x for x in api.audit(tok) if x["action"] == "gw_attendance_exported"][0]
    assert "Bawaan V58" in str(a)


def test_crud_versi_default_arsip(app):
    main, api, tok = app
    h = api.h(tok)
    lst = _ok(api.c.get("/api/v1/export-templates", headers=h, params={"scope": "gw"}))
    v58 = next(t for t in lst["items"] if t["name"] == "Bawaan V58")
    assert api.c.put(f"/api/v1/export-templates/{v58['id']}", headers=h, json={"name": "X"}).status_code == 400
    bad = api.c.post("/api/v1/export-templates", headers=h, json={"scope": "gw", "name": "Rusak", "definition": {"sheets": [{"jenis": "grafik"}]}})
    assert bad.status_code == 400 and bad.json()["detail"]["errors"]
    dup = _ok(api.c.post(f"/api/v1/export-templates/{v58['id']}/duplicate", headers=h, json={"name": "SUB khusus", "target": "SUB"}))
    assert dup["version"] == 1 and dup["target"] == "SUB" and not dup["is_builtin"]
    d = dup["definition"]
    d["sheets"][1]["judul"][0]["teks"] = "REKAP {gw_nama} {BULAN} {tahun}"
    up = _ok(api.c.put(f"/api/v1/export-templates/{dup['id']}", headers=h, json={"definition": d, "base_version": 1, "note": "judul"}))
    assert up["version"] == 2
    assert api.c.put(f"/api/v1/export-templates/{dup['id']}", headers=h, json={"definition": d, "base_version": 1, "name": "lain"}).status_code == 409
    vers = _ok(api.c.get(f"/api/v1/export-templates/{dup['id']}/versions", headers=h))["items"]
    assert [v["version"] for v in vers] == [2, 1]
    _ok(api.c.post(f"/api/v1/export-templates/{dup['id']}/default", headers=h, json={"target": "SUB"}))
    assert _ok(api.c.get("/api/v1/export-templates", headers=h, params={"scope": "gw", "target": "SUB"}))["default_id"] == dup["id"]
    assert _ok(api.c.get("/api/v1/export-templates", headers=h, params={"scope": "gw", "target": "SEA"}))["default_id"] == v58["id"]
    r = api.c.get("/api/v1/shelter/gw/export-attendance.xlsx", headers=h, params={"gw": "SUB", "month": MON})
    assert load_workbook(io.BytesIO(r.content))["PHL 2026-11"]["A1"].value == "REKAP Gateway SUB NOVEMBER 2026"
    rs = _ok(api.c.post(f"/api/v1/export-templates/{dup['id']}/restore", headers=h, json={"version": 1}))
    assert rs["version"] == 3 and rs["definition"]["sheets"][1]["judul"][0]["teks"].startswith("ABSENSI KARYAWAN")
    assert api.c.delete(f"/api/v1/export-templates/{dup['id']}", headers=h).status_code == 400  # belum diarsipkan
    _ok(api.c.post(f"/api/v1/export-templates/{dup['id']}/archive", headers=h, json={"archived": True}))
    assert _ok(api.c.get("/api/v1/export-templates", headers=h, params={"scope": "gw", "target": "SUB"}))["default_id"] == v58["id"]
    _ok(api.c.delete(f"/api/v1/export-templates/{dup['id']}", headers=h))
    acts = {x["action"] for x in api.audit(tok)}
    assert {"export_template_created", "export_template_updated", "export_template_default_set", "export_template_archived",
            "export_template_deleted"} <= acts


def test_pratinjau_dan_ekspor_job(app):
    main, api, tok = app
    h = api.h(tok)
    pv = _ok(api.c.post("/api/v1/export-templates/preview", headers=h, json={"scope": "gw", "target": "SUB", "month": MON}))
    assert not pv["sample"] and pv["sheets"][0]["name"] == "RINGKASAN"
    assert N1 not in str(pv) and N2 not in str(pv)                       # NIK disamarkan
    smp = _ok(api.c.post("/api/v1/export-templates/preview", headers=h, json={"scope": "gw", "sample": True, "month": MON}))
    assert smp["sample"]
    madiun = next(t for t in _ok(api.c.get("/api/v1/export-templates", headers=h, params={"scope": "gw"}))["items"] if t["name"] == "Gateway Madiun")
    r = _ok(api.c.post("/api/v1/export-templates/export", headers=h, json={"scope": "gw", "target": "SUB", "month": MON, "template_id": madiun["id"]}))
    st = wait_job(api, tok, r["job_id"])
    assert st["status"] == "done", st
    assert (st["stage_no"], st["stage_total"]) == (4, 4)
    assert st["message"].startswith("Ekspor selesai 3/3 sheet") and "masuk PERIKSA" in st["message"]  # tanpa Jam Out → tanpa sheet lembur
    f = api.c.get(f"/api/v1/jobs/{r['job_id']}/file", headers=h)
    assert f.status_code == 200
    assert load_workbook(io.BytesIO(f.content)).sheetnames[:2] == ["PROCESSING MDN", "PHL MDN"]
    a = [x for x in api.audit(tok) if x["action"] == "attendance_template_exported"][0]
    assert "Gateway Madiun" in str(a)
    sample = api.c.post("/api/v1/export-templates/sample.xlsx", headers=h, json={"scope": "gw", "template_id": madiun["id"], "month": MON})
    assert sample.status_code == 200 and load_workbook(io.BytesIO(sample.content)).sheetnames[0] == "PROCESSING MDN"
    tanpa = _ok(api.c.post("/api/v1/export-templates/export", headers=h, json={"scope": "gw", "target": "SUB", "month": "2027-01"}))
    st2 = wait_job(api, tok, tanpa["job_id"])
    assert st2["status"] == "failed" and "Tidak ada proyek" in st2["message"]


def test_izin_export_template(app):
    main, api, tok = app
    _, ptok = api.user(tok, "personalia1", "personalia")
    assert api.c.get("/api/v1/export-templates", headers=api.h(ptok), params={"scope": "gw"}).status_code == 403
    api.set_matrix(tok, "personalia", salaryModule="view")
    lst = api.c.get("/api/v1/export-templates", headers=api.h(ptok), params={"scope": "gw"})
    assert lst.status_code == 200 and lst.json()["can_edit"] is False     # boleh memilih template saat ekspor
    tid = lst.json()["items"][0]["id"]
    assert api.c.post(f"/api/v1/export-templates/{tid}/duplicate", headers=api.h(ptok), json={}).status_code == 403
    assert api.c.post("/api/v1/name-aliases", headers=api.h(ptok), json={"scope": "gw", "alias_name": "x", "nik": N1}).status_code == 403
    api.set_matrix(tok, "personalia", export_template="edit")
    assert api.c.post(f"/api/v1/export-templates/{tid}/duplicate", headers=api.h(ptok), json={}).status_code == 200


def test_padanan_nama(app):
    main, api, tok = app
    h = api.h(tok)
    eid = api.employee(tok, employee_name="Krisdianto", nik=N2)
    assert eid
    assert api.c.post("/api/v1/name-aliases", headers=h, json={"scope": "gw", "target": "SUB", "alias_name": "Kris", "nik": "123"}).status_code == 400
    assert api.c.post("/api/v1/name-aliases", headers=h, json={"scope": "gw", "target": "SUB", "alias_name": "Kris", "nik": "3578000000009999"}).status_code == 400
    ok = _ok(api.c.post("/api/v1/name-aliases", headers=h, json={"scope": "gw", "target": "SUB", "alias_name": "Kris D.", "nik": N2}))
    assert ok["employee_name"] == "Krisdianto"
    items = _ok(api.c.get("/api/v1/name-aliases", headers=h, params={"scope": "gw", "target": "SUB"}))["items"]
    assert items[0]["alias_name"] == "Kris D." and N2 not in str(items)
    with main.db() as conn:
        assert main._alias_map(conn, "gw", "SUB") == {"kris d": N2}
    _ok(api.c.delete(f"/api/v1/name-aliases/{items[0]['id']}", headers=h))
