"""V57 — templat PKWT/PKHL, nomor otomatis, keputusan perpanjangan, tautan Microsoft."""
import io


def ok(r, code=200):
    assert r.status_code == code, r.text
    return r.json() if r.headers.get("content-type", "").startswith("application/json") else r


def test_generate_contract_auto_number_and_template(api):
    o = api.owner(); h = api.h(o)
    e = api.employee(o, nik="3578000000000001", employee_name="Budi Contoh", site_name="GW SEA", address="Jl. Mawar 1", date_of_birth="2000-10-05")
    ok(api.c.put("/api/v1/contracts/settings", headers=h, json={"pkwt": {"next_seq": 10409},
       "company": {"pihak_pertama": "IWAN SUJATMIKO", "kota": "Surabaya"},
       "sites": {"GW SEA": {"klien": "PT GLOBAL YIMI CARGO - SURABAYA", "posisi": "Processing", "upah": "145000", "satuan": "per hari", "kode": "GYC"}}}))
    r = ok(api.c.post("/api/v1/contracts/generate", headers=h, json={"kind": "pkwt", "employee_id": e, "start_date": "2026-07-15", "end_date": "2027-07-14"}))
    from urllib.parse import unquote
    assert unquote(r.headers["x-contract-number"]) == "10409/PKWT-DIRECT/HRD-SIG/GYC/VII/2026"
    from docx import Document
    text = "\n".join(p.text for p in Document(io.BytesIO(r.content)).paragraphs)
    assert "BUDI CONTOH" in text and "15 Juli 2026" in text and "145.000 (seratus empat puluh lima ribu rupiah)" in text and "GLOBAL YIMI" in text
    r2 = ok(api.c.post("/api/v1/contracts/generate", headers=h, json={"kind": "pkwt", "employee_id": e, "start_date": "2027-07-15", "end_date": "2028-07-14"}))
    assert unquote(r2.headers["x-contract-number"]).startswith("10410/")
    # templat sendiri
    from docx import Document as D
    d = D(); d.add_paragraph("KONTRAK {{NAMA}} nomor {{NOMOR}} mulai {{TANGGAL_MULAI}}"); buf = io.BytesIO(); d.save(buf)
    up = ok(api.c.put("/api/v1/contracts/templates/pkwt", headers=h, files={"file": ("t.docx", buf.getvalue(), "application/octet-stream")}))
    assert up["placeholders"] == ["NAMA", "NOMOR", "TANGGAL_MULAI"]
    r3 = ok(api.c.post("/api/v1/contracts/generate", headers=h, json={"kind": "pkwt", "employee_id": e, "start_date": "2026-01-01", "end_date": "2026-06-30", "number": "X-1"}))
    assert Document(io.BytesIO(r3.content)).paragraphs[0].text == "KONTRAK BUDI CONTOH nomor X-1 mulai 01 Januari 2026"
    assert ok(api.c.get("/api/v1/contracts/templates/pkwt", headers=h))["custom"] is True


def test_renewal_decision_changes_alerts(api):
    from datetime import date, timedelta
    o = api.owner(); h = api.h(o)
    e = api.employee(o, nik="3578000000000001", employee_name="Budi")
    s, en = (date.today() - timedelta(days=300)).isoformat(), (date.today() + timedelta(days=10)).isoformat()
    cid = ok(api.c.post(f"/api/v1/pkwt/{e}/contracts", headers=h, data={"link_url": "https://drive.google.com/file/d/AAAAAAAAAAAA/view", "start_date": s, "end_date": en}))["id"]
    assert api.c.post(f"/api/v1/contracts/pkwt/{cid}/decision", headers=h, json={"decision": "tidak"}).status_code == 400
    ok(api.c.post(f"/api/v1/contracts/pkwt/{cid}/decision", headers=h, json={"decision": "tidak", "note": "Kinerja"}))
    it = [x for x in ok(api.c.get("/api/v1/alerts", headers=h))["items"] if x.get("employee_id") == e][0]
    assert it["issues"][0]["key"] == "not_renewed" and it["decision"] == "tidak"
    r = ok(api.c.post(f"/api/v1/contracts/pkwt/{cid}/decision", headers=h, json={"decision": "perpanjang"}))
    assert r["next"]["start_date"] == (date.today() + timedelta(days=11)).isoformat()


def test_microsoft_links():
    from app.domains.documents import contract_reader as cr
    assert cr.microsoft_download_url("https://acme.sharepoint.com/:b:/s/x/Ea?e=1").endswith("&download=1")
    assert cr.microsoft_download_url("https://1drv.ms/b/s!Ab").startswith("https://api.onedrive.com/v1.0/shares/u!")
    assert cr.microsoft_download_url("https://drive.google.com/file/d/x/view") is None
