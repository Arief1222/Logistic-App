"""V55 — Baca masa berlaku PKWT / PKHL dari dokumen (PDF / tautan)."""
from __future__ import annotations

import pytest
from conftest import xlsx_bytes


def ok(r, code=200):
    assert r.status_code == code, r.text
    return r.json()


def make_pdf(lines: list[str]) -> bytes:
    """PDF teks sederhana tanpa pustaka tambahan (data uji fiktif)."""
    esc = lambda s: s.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
    body = "BT /F1 10 Tf 50 800 Td 14 TL " + " ".join(f"({esc(l)}) Tj T*" for l in lines) + " ET"
    objs = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
            "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
            f"<< /Length {len(body)} >>\nstream\n{body}\nendstream"]
    out = b"%PDF-1.4\n"; offs = []
    for i, o in enumerate(objs, 1):
        offs.append(len(out)); out += f"{i} 0 obj\n{o}\nendobj\n".encode("latin-1")
    xref = len(out)
    out += f"xref\n0 {len(objs) + 1}\n0000000000 65535 f \n".encode() + b"".join(f"{o:010d} 00000 n \n".encode() for o in offs)
    out += f"trailer\n<< /Size {len(objs) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF".encode()
    return out


FILLER = ["Pasal 5 Tata Tertib. PIHAK KEDUA wajib mematuhi seluruh peraturan perusahaan dan pengguna jasa."] * 4


def pkwt_pdf(nik="3578000000000001", name="BUDI CONTOH", period="terhitung mulai tanggal 15 Juli 2026 sampai dengan 15 Juli 2027."):
    return make_pdf(["PERJANJIAN KERJA WAKTU TERTENTU", "NOMOR : 123/PKWT/HRD/VII/2026", "1. Nama Lengkap : PEJABAT HRD",
                     "Jabatan : Branch Manager", "2. Nama Lengkap : " + name, "Tempat/Tanggal Lahir : SURABAYA, 05 Oktober 2000",
                     "No. KTP : " + nik, "Pasal 1", "2. Perjanjian ini " + period, *FILLER])


def pkhl_pdf(nik="3578000000000002", name="SITI CONTOH"):
    return make_pdf(["PERJANJIAN KERJA HARIAN LEPAS", "Nomor : 77/PKHL/SIG/2026", "Nama : " + name, "NIK : " + nik,
                     "Perjanjian ini dibuat untuk jangka waktu 21 (dua puluh satu) hari terhitung mulai tanggal 01/08/2026.", *FILLER])


# ---------------------------------------------------------------------------- unit
def test_parse_period_variants():
    from app.domains.documents import contract_reader as cr
    r = cr.read_document(content=pkwt_pdf(), filename="x.pdf")
    assert (r["doc_type"], r["contract_number"], r["start_date"], r["end_date"]) == ("PKWT", "123/PKWT/HRD/VII/2026", "2026-07-15", "2027-07-15")
    assert (r["nik"], r["name"], r["text_method"], r["warnings"]) == ("3578000000000001", "BUDI CONTOH", "text", [])
    r = cr.read_document(content=pkhl_pdf())
    assert (r["doc_type"], r["start_date"], r["end_date"], r["period_method"]) == ("PKHL", "2026-08-01", "2026-08-21", "jangka waktu 21 hari")
    t = "PKWT Nama : A B NIK : 3578 0000 0000 0003 berlaku mulai 1 Sept 2026 s/d 28 Pebruari 2027. lahir 3 Maret 2001"
    r = cr.parse_contract(t)
    assert (r["start_date"], r["end_date"], r["nik"]) == ("2026-09-01", "2027-02-28", "3578000000000003")
    r = cr.parse_contract("PKWT jangka waktu 1 (satu) tahun terhitung sejak tanggal 31 Januari 2026")
    assert (r["start_date"], r["end_date"]) == ("2026-01-31", "2027-01-30")
    r = cr.parse_contract("PERJANJIAN KERJA WAKTU TERTENTU tanpa tanggal")
    assert not r["start_date"] and any("tidak ditemukan" in w for w in r["warnings"])


def test_filename_fallback_and_links():
    from app.domains.documents import contract_reader as cr
    assert cr.parse_filename("Kontrak_3578000000000009_ACHMAD CONTOH (1).pdf") == {"nik": "3578000000000009", "name": "ACHMAD CONTOH"}
    r = cr.parse_contract("PERJANJIAN KERJA WAKTU TERTENTU mulai tanggal 1 Juli 2026 sampai dengan 31 Desember 2026",
                          "Kontrak_3578000000000009_ACHMAD_CONTOH.pdf")
    assert r["nik"] == "3578000000000009" and r["sources"] == {"nik": "nama file", "name": "nama file"}
    assert cr.drive_file_id("https://drive.google.com/file/d/1pBEbPA82RLx9J6jw9ihh9cpAI9SMhWri/view?usp=sharing") == ("file", "1pBEbPA82RLx9J6jw9ihh9cpAI9SMhWri")
    assert cr.drive_file_id("https://drive.google.com/open?id=1pBEbPA82RLx9J6jw9") == ("file", "1pBEbPA82RLx9J6jw9")
    assert cr.drive_file_id("https://docs.google.com/document/d/1AbcDefGhijk/edit") == ("doc", "1AbcDefGhijk")
    page = ('<form id="download-form" action="https://drive.usercontent.google.com/download" method="get">'
            '<input type="hidden" name="id" value="ABC"><input type="hidden" name="confirm" value="t"></form>')
    assert cr._drive_confirm_url(page) == "https://drive.usercontent.google.com/download?id=ABC&confirm=t"
    with pytest.raises(cr.ReadError) as e:
        cr.fetch_pdf("https://contoh.example.com/a.pdf")
    assert e.value.code == "host_not_allowed"
    with pytest.raises(cr.ReadError):
        cr.fetch_pdf("http://drive.google.com/file/d/abcdefghijkl/view")


# ---------------------------------------------------------------------------- API
@pytest.fixture()
def fake_links(monkeypatch):
    from app.domains.documents import contract_reader as cr
    docs: dict[str, bytes] = {}
    def fetch(url):
        if url not in docs:
            raise cr.ReadError("File di Google Drive tidak dibagikan publik.", "not_shared")
        return docs[url], ""
    monkeypatch.setattr(cr, "fetch_pdf", fetch)
    cr._cache.clear()
    return docs


def test_read_endpoint_pdf_and_link(api, fake_links):
    owner = api.owner(); h = api.h(owner)
    emp = api.employee(owner, employee_name="Budi Contoh", nik="3578000000000001")
    r = ok(api.c.post("/api/v1/contracts/read", headers=h, data={"kind": "pkwt"},
                      files={"file": ("k.pdf", pkwt_pdf(), "application/pdf")}))
    assert r["result"]["start_date"] == "2026-07-15" and r["employee"]["id"] == emp and r["employee"]["nik_ok"]
    assert r["result"]["warnings"] == []
    fake_links["https://drive.google.com/file/d/AAAAAAAAAAAA/view"] = pkwt_pdf(name="ORANG LAIN")
    r = ok(api.c.post("/api/v1/contracts/read", headers=h, data={"kind": "pkwt", "employee_id": emp,
                                                                  "link_url": "https://drive.google.com/file/d/AAAAAAAAAAAA/view"}))
    assert any("Nama di dokumen" in w for w in r["result"]["warnings"])
    r = api.c.post("/api/v1/contracts/read", headers=h, data={"kind": "pkwt", "link_url": "https://drive.google.com/file/d/BBBBBBBBBBBB/view"})
    assert r.status_code == 422 and "tidak dibagikan" in r.json()["detail"]
    r = ok(api.c.post("/api/v1/contracts/read", headers=h, data={"kind": "pkhl"}, files={"file": ("k.pdf", pkwt_pdf(), "application/pdf")}))
    assert any("terbaca sebagai PKWT" in w for w in r["result"]["warnings"])
    acts = [a["action"] for a in api.audit(owner)]
    assert "contract_read" in acts and "contract_read_failed" in acts


def test_read_endpoint_permissions_and_masking(api, fake_links):
    owner = api.owner()
    api.set_matrix(owner, "relation_officer", pkwt="edit", pkhl="view", sensitive="none")
    _, ro = api.user(owner, "andi", "relation_officer")
    f = {"file": ("k.pdf", pkwt_pdf(), "application/pdf")}
    r = ok(api.c.post("/api/v1/contracts/read", headers=api.h(ro), data={"kind": "pkwt"}, files=f))
    assert "•" in r["result"]["nik"]
    assert api.c.post("/api/v1/contracts/read", headers=api.h(ro), data={"kind": "pkhl"}, files=f).status_code == 403


def test_import_reads_dates_from_links(api, fake_links):
    owner = api.owner(); h = api.h(owner); api.approvals_off(owner)
    e1 = api.employee(owner, nik="3578000000000001")
    api.employee(owner, nik="3578000000000004", employee_name="Joko")
    fake_links["https://drive.google.com/file/d/LINK1aaaaaaa/view"] = pkwt_pdf()
    fake_links["https://drive.google.com/file/d/LINK2aaaaaaa/view"] = pkwt_pdf(nik="3578000000000099")
    rows = [["NIK", "Link PDF PKWT", "Nomor PKWT", "Tanggal Mulai", "Tanggal Berakhir"],
            ["3578000000000001", "https://drive.google.com/file/d/LINK1aaaaaaa/view", "", "", ""],
            ["3578000000000004", "https://drive.google.com/file/d/LINK2aaaaaaa/view", "", "", ""]]
    f = {"file": ("p.xlsx", xlsx_bytes("LOG_PKWT", rows), "application/octet-stream")}
    prev = ok(api.c.post("/api/v1/pkwt/import", headers=h, files=f, data={"dry_run": "true", "read_links": "true"}))
    assert prev["summary"]["new"] == 1 and prev["summary"]["invalid"] == 1
    new = [r for r in prev["rows"] if r["action"] == "new"][0]
    assert new["start"] == "2026-07-15" and "Terbaca otomatis" in new["reason"]
    assert "NIK di dokumen berbeda" in [r for r in prev["rows"] if r["action"] == "invalid"][0]["reason"]
    ok(api.c.post("/api/v1/pkwt/import", headers=h, files=f, data={"dry_run": "false", "read_links": "true"}))
    c = ok(api.c.get(f"/api/v1/pkwt/{e1}/contracts", headers=h))["items"][0]
    assert (c["contract_number"], c["start_date"], c["end_date"]) == ("123/PKWT/HRD/VII/2026", "2026-07-15", "2027-07-15")
    # tanpa read_links: perilaku lama (tanggal kosong)
    prev = ok(api.c.post("/api/v1/pkwt/import", headers=h, files=f, data={"dry_run": "true"}))
    assert all(not r.get("auto_read") for r in prev["rows"])


def test_autofill_existing_undated_documents(api, fake_links):
    owner = api.owner(); h = api.h(owner)
    reg = api.employee(owner, nik="3578000000000001", employee_name="Budi Contoh")
    phl = api.employee(owner, nik="3578000000000002", employee_name="Siti Contoh", employment_type="PHL")
    fake_links["https://drive.google.com/file/d/OLDLINKaaaaa/view"] = pkwt_pdf()
    ok(api.c.post(f"/api/v1/pkwt/{reg}/contracts", headers=h, data={"link_url": "https://drive.google.com/file/d/OLDLINKaaaaa/view"}))
    ok(api.c.post("/api/v1/shelter/pkhl-documents", headers=h, data={"employee_id": phl},
                  files={"file": ("pkhl.pdf", pkhl_pdf(), "application/pdf")}))
    prev = ok(api.c.post("/api/v1/pkwt/autofill-dates", headers=h, json={"dry_run": True}))
    assert prev["total_undated"] == 1 and prev["ready"] == 1
    it = prev["items"][0]
    assert it["proposed"] == {"number": "123/PKWT/HRD/VII/2026", "start": "2026-07-15", "end": "2027-07-15"}
    res = ok(api.c.post("/api/v1/pkwt/autofill-dates", headers=h, json={"dry_run": False, "items": [{"id": it["id"], **it["proposed"]}]}))
    assert res["updated"] == 1
    c = ok(api.c.get(f"/api/v1/pkwt/{reg}/contracts", headers=h))["items"][0]
    assert (c["start_date"], c["end_date"]) == ("2026-07-15", "2027-07-15")
    assert ok(api.c.post("/api/v1/pkwt/autofill-dates", headers=h, json={"dry_run": True}))["total_undated"] == 0
    prev = ok(api.c.post("/api/v1/pkhl/autofill-dates", headers=h, json={"dry_run": True}))
    it = prev["items"][0]
    assert it["status"] == "ok" and it["proposed"]["end"] == "2026-08-21" and it["source"] == "PDF"
    ok(api.c.post("/api/v1/pkhl/autofill-dates", headers=h, json={"dry_run": False, "items": [{"id": it["id"], **it["proposed"]}]}))
    hist = ok(api.c.get(f"/api/v1/shelter/employees/{phl}/history", headers=h))
    assert any(x["action"] == "pkhl_dates_from_document" for x in hist["items"])
