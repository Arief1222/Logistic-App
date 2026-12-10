"""V56 — dokumen ganda, melengkapi kontrak kosong, status baca, baca per dokumen, ubah PKHL."""
from __future__ import annotations

from conftest import xlsx_bytes
from test_v55_contract_reader import fake_links, pkhl_pdf, pkwt_pdf  # noqa: F401


def ok(r, code=200):
    assert r.status_code == code, r.text
    return r.json()


L_SHARE = "https://drive.google.com/file/d/FILEAAAAAAAA/view?usp=sharing"
L_VIEW = "https://drive.google.com/file/d/FILEAAAAAAAA/view"
HEAD = ["NIK", "Link PDF PKWT", "Nomor PKWT", "Tanggal Mulai", "Tanggal Berakhir"]


def imp(api, h, rows, read="true", dry=False):
    f = {"file": ("p.xlsx", xlsx_bytes("LOG_PKWT", [HEAD, *rows]), "x")}
    return ok(api.c.post("/api/v1/pkwt/import", headers=h, files=f, data={"dry_run": "true" if dry else "false", "read_links": read}))


def test_link_variants_complete_existing_contract(api, fake_links):
    o = api.owner(); h = api.h(o); api.approvals_off(o)
    e = api.employee(o, nik="3578000000000001", employee_name="Budi Contoh")
    fake_links[L_SHARE] = fake_links[L_VIEW] = pkwt_pdf()
    imp(api, h, [["3578000000000001", L_SHARE, "", "", ""]], read="false")   # data lama: tautan tanpa tanggal
    prev = imp(api, h, [["3578000000000001", L_VIEW, "", "", ""]], dry=True)
    assert prev["summary"]["update"] == 1 and prev["summary"]["add"] == 0
    imp(api, h, [["3578000000000001", L_VIEW, "", "", ""]])
    d = ok(api.c.get(f"/api/v1/pkwt/{e}/contracts", headers=h))
    assert len(d["items"]) == 1
    c = d["items"][0]
    assert (c["start_date"], c["end_date"], c["date_source"], c["read_status"]) == ("2026-07-15", "2027-07-15", "auto", "ok")
    assert d["summary"]["alerts"] == [] or "no_dates" not in d["summary"]["alerts"]
    # tautan sama persis → juga melengkapi (dulu: "Sama", dilewati)
    e2 = api.employee(o, nik="3578000000000002", employee_name="Dua")
    fake_links["https://drive.google.com/file/d/FILEBBBBBBBB/view"] = pkwt_pdf(nik="3578000000000002", name="DUA")
    imp(api, h, [["3578000000000002", "https://drive.google.com/file/d/FILEBBBBBBBB/view", "", "", ""]], read="false")
    imp(api, h, [["3578000000000002", "https://drive.google.com/file/d/FILEBBBBBBBB/view", "", "", ""]])
    items = ok(api.c.get(f"/api/v1/pkwt/{e2}/contracts", headers=h))["items"]
    assert len(items) == 1 and items[0]["start_date"] == "2026-07-15"
    # form manual dengan tautan varian → melengkapi, tidak menambah
    r = ok(api.c.post(f"/api/v1/pkwt/{e}/contracts", headers=h, data={"link_url": L_SHARE + "&x=1", "notes": "x"}), 409)
    assert "sudah tersimpan" in r["detail"]


def test_failed_read_status_is_kept(api, fake_links):
    o = api.owner(); h = api.h(o); api.approvals_off(o)
    e = api.employee(o, nik="3578000000000001")
    fake_links["https://drive.google.com/file/d/NOPERIODaaaa/view"] = pkwt_pdf(period="tanpa tanggal.")
    imp(api, h, [["3578000000000001", "https://drive.google.com/file/d/NOPERIODaaaa/view", "", "", ""],
                 ["3578000000000001", "https://drive.google.com/file/d/PRIVATEaaaaa/view", "", "", ""]][:1])
    p = ok(api.c.get("/api/v1/pkwt", headers=h))["items"][0]["pkwt"]
    assert p["read_status"] == "not_found" and "tidak ditemukan" in p["read_note"]
    assert p["contract_number"] == "123/PKWT/HRD/VII/2026" and p["undated_count"] == 1


def test_dedupe_existing_duplicates(api):
    o = api.owner(); h = api.h(o)
    e = api.employee(o, nik="3578000000000001")
    main = api.main
    with main.db() as conn:  # kondisi V55: dua kontrak ke file yang sama (satu kosong, satu bertanggal)
        emp = conn.execute("SELECT * FROM employees WHERE id=?", (e,)).fetchone()
        for link, num, s, en in ((L_SHARE, "", "", ""), (L_VIEW, "A-1", "2026-07-15", "2027-07-15")):
            conn.execute("""INSERT INTO pkwt_contracts(id,employee_id,contract_number,start_date,end_date,link_url,link_key,created_at,updated_at)
                VALUES(?,?,?,?,?,?,?,datetime('now'),datetime('now'))""", (link[-8:] + num, e, num, s, en, link, main.link_key(link)))
    s = ok(api.c.get("/api/v1/pkwt", headers=h))
    assert s["duplicate"] == 1 and "duplicate" in s["items"][0]["pkwt"]["alerts"]
    assert ok(api.c.post("/api/v1/pkwt/autofill-dates", headers=h, json={"dry_run": True}))["duplicates"] == 1
    prev = ok(api.c.post("/api/v1/pkwt/dedupe", headers=h, json={"dry_run": True}))
    assert prev["ready"] == 1 and prev["items"][0]["keep"]["number"] == "A-1"
    res = ok(api.c.post("/api/v1/pkwt/dedupe", headers=h, json={"dry_run": False, "keeper_ids": [prev["items"][0]["keeper_id"]]}))
    assert res["removed"] == 1
    d = ok(api.c.get(f"/api/v1/pkwt/{e}/contracts", headers=h))
    assert len(d["items"]) == 1 and d["summary"]["alerts"] == []


def test_read_stored_and_update_pkhl(api, fake_links):
    o = api.owner(); h = api.h(o)
    e = api.employee(o, nik="3578000000000002", employee_name="Siti Contoh", employment_type="PHL")
    doc = ok(api.c.post("/api/v1/shelter/pkhl-documents", headers=h, data={"employee_id": e},
                        files={"file": ("p.pdf", pkhl_pdf(), "application/pdf")}))["id"]
    r = ok(api.c.post(f"/api/v1/documents/pkhl/{doc}/read", headers=h))["result"]
    assert (r["start_date"], r["end_date"]) == ("2026-08-01", "2026-08-21")
    ok(api.c.patch(f"/api/v1/shelter/pkhl-documents/{doc}", headers=h,
                   json={"valid_from": r["start_date"], "valid_until": r["end_date"], "contract_number": r["contract_number"], "date_source": "auto"}))
    item = ok(api.c.get("/api/v1/shelter/pkhl-documents", headers=h, params={"employee_id": e}))["items"][0]
    assert (item["valid_until"], item["date_source"]) == ("2026-08-21", "auto")
    # PDF identik diunggah lagi → tidak menambah
    assert api.c.post("/api/v1/shelter/pkhl-documents", headers=h, data={"employee_id": e},
                      files={"file": ("p2.pdf", pkhl_pdf(), "application/pdf")}).status_code == 409


def test_alerts_center_and_scope(api):
    o = api.owner(); h = api.h(o)
    a = api.employee(o, nik="3578000000000001", employee_name="Abdul", site_name="GW SEA")
    api.employee(o, nik="3578000000000002", employee_name="Bayu", site_name="GW MADIUN")
    ok(api.c.post(f"/api/v1/pkwt/{a}/contracts", headers=h, data={"link_url": "https://drive.google.com/file/d/X1aaaaaaaaaa/view",
                                                                   "start_date": "2025-01-01", "end_date": "2025-12-31"}))
    d = ok(api.c.get("/api/v1/alerts", headers=h))
    by = {x["employee_name"]: x for x in d["items"]}
    assert by["Abdul"]["level"] == "red" and by["Abdul"]["issues"][0]["key"] == "expired"
    assert by["Bayu"]["issues"][0]["key"] == "missing"
    assert all(a_["go"] != "shelter" for a_ in d["attention"])
    # akun ber-site hanya melihat site-nya; akun tanpa akses PKWT tidak melihat PKWT
    _, ro = api.user(o, "sea", "relation_officer", site_scope=["GW SEA"])
    names = {x["employee_name"] for x in ok(api.c.get("/api/v1/alerts", headers=api.h(ro)))["items"]}
    assert names == {"Abdul"}


def test_shelter_menu_hidden_by_default(api):
    o = api.owner(); h = api.h(o)
    assert "shelter" not in ok(api.c.get("/api/v1/auth/role-access", headers=h))["menus"]
    assert "attendance" not in ok(api.c.get("/api/v1/shelter/dashboard/summary", headers=h))["sections"]


def test_module_alerts_names_and_files(api):
    o = api.owner(); h = api.h(o)
    api.employee(o, nik="3578000000000001", employee_name="Abdul Rochim")
    r = ok(api.c.post("/api/v1/shelter/module-names-check", headers=h, json={"names": ["ABDUL ROCHIM", "Siapa Ini"]}))
    assert r["unknown"] == ["Siapa Ini"]
    items = [{"key": "p1", "name": "Nabati Surabaya", "period": "2026-01", "site": "Nabati Surabaya", "start": "2026-01-01", "end": "2026-02-01",
              "tagihan": 1000000, "days_missing": 3, "rek_bad": 2, "unknown_names": 1},
             {"key": "p2", "name": "BYD", "period": "2026-01", "site": "BYD", "start": "2026-01-01", "end": "2026-02-01", "tagihan": 5, "inv_no": "INV-1"}]
    ok(api.c.post("/api/v1/shelter/module-summary", headers=h, json={"module": "jnt", "replace": True, "items": items}))
    d = ok(api.c.get("/api/v1/alerts", headers=h))
    scm = [x for x in d["items"] if x["menu"] == "scm"]
    assert len(scm) == 1 and {i["key"] for i in scm[0]["issues"]} == {"days_missing", "rek_bad", "unknown_names", "invoice_missing"}
    assert any(a["key"] == "scm_invoice_missing" for a in d["attention"])
    _, ro = api.user(o, "byd", "relation_officer", site_scope=["BYD"])
    assert not [x for x in ok(api.c.get("/api/v1/alerts", headers=api.h(ro)))["items"] if x["menu"] == "scm"]
    # gambar terenkripsi
    body = {"pid": "p1", "iv": "AAAA", "d": "QUJD", "mi": "AAAA", "m": "QUJD"}
    ok(api.c.put("/api/v1/shelter/module-files/jnt/i123", headers=h, json=body))
    assert ok(api.c.get("/api/v1/shelter/module-files/jnt", headers=h, params={"pids": "p1"}))["items"][0]["id"] == "i123"
    assert ok(api.c.get("/api/v1/shelter/module-files/jnt/i123", headers=h))["d"] == "QUJD"
    assert api.c.put("/api/v1/shelter/module-files/jnt/i124", headers=h, json={**body, "d": "<script>"}).status_code == 400
    ok(api.c.delete("/api/v1/shelter/module-files/jnt/i123", headers=h))
    assert ok(api.c.get("/api/v1/shelter/module-files/jnt", headers=h, params={"pids": "p1"}))["items"] == []
