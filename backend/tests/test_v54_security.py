"""V54 — keamanan lintas bagian: token extension, masking, ekspor penuh, /docs, hak akses dari matriks."""
from conftest import PASSWORD, SERVICE_TOKEN


def test_extension_token_and_shelter_endpoints_removed(api):
    """V58: Chrome Extension & Dokumentasi Shelter dihapus — token lama tidak berlaku, endpoint pesan WhatsApp tidak ada."""
    owner = api.owner()
    emp = api.employee(owner, nik="3578000000000001")
    svc = api.h(SERVICE_TOKEN)
    for method, path in [("get", "/api/v1/shelter/employees"), ("get", f"/api/v1/shelter/employees/{emp}"), ("get", "/api/v1/auth/audit")]:
        assert getattr(api.c, method)(path, headers=svc).status_code == 401, path
    h = api.h(owner)
    for method, path in [("get", "/api/v1/shelter/whatsapp/ping"), ("post", "/api/v1/shelter/whatsapp/import"), ("get", "/api/v1/shelter/imports"),
                         ("get", "/api/v1/shelter/attendance"), ("get", "/api/v1/shelter/documents/ocr")]:
        assert getattr(api.c, method)(path, headers=h).status_code in (404, 405), path


def test_docs_disabled_and_phones_removed(api):
    owner = api.owner()
    assert api.c.get("/docs").status_code == 404
    assert api.c.get("/openapi.json").status_code == 404
    assert api.c.get("/api/v1/bpjs/phones", headers=api.h(owner)).status_code in (404, 405)  # endpoint dihapus
    assert api.c.get("/").json()["docs"] is None


def test_masking_is_server_side_and_reveal_is_logged(api):
    owner = api.owner()
    emp = api.employee(owner, nik="3578000000000001", phone_number="081234567890", bank_account_number="1234567890",
                       address="Jl. Mawar 1", date_of_birth="1990-02-03")
    for params in ({}, {"mask": "0"}, {"mask": "false"}):
        it = api.c.get("/api/v1/shelter/employees", headers=api.h(owner), params=params).json()["items"][0]
        assert it["nik"] == "••••••••0001" and "Mawar" not in it["address"] and "1990" not in it["date_of_birth"]
    one = api.c.get(f"/api/v1/shelter/employees/{emp}", headers=api.h(owner)).json()
    assert one["masked"] and one["nik"].endswith("0001") and one["nik"] != "3578000000000001"
    full = api.c.get(f"/api/v1/shelter/employees/{emp}", headers=api.h(owner), params={"reveal": 1, "context": "detail"}).json()
    assert full["nik"] == "3578000000000001" and full["address"] == "Jl. Mawar 1"
    assert api.audit(owner, action="sensitive_revealed")[0]["entity_id"] == emp
    # Personalia tanpa izin "Data penting"
    api.set_matrix(owner, "personalia", sensitive="none")
    _, pers = api.user(owner, "rina", "personalia")
    assert api.c.get(f"/api/v1/shelter/employees/{emp}", headers=api.h(pers), params={"reveal": 1}).status_code == 403
    assert api.c.post("/api/v1/employees/reveal", headers=api.h(pers), json={"employee_ids": [emp]}).status_code == 403
    # Pencarian tidak bisa menebak NIK sebagian
    assert api.c.get("/api/v1/shelter/employees", headers=api.h(pers), params={"q": "357800"}).json()["items"] == []
    assert len(api.c.get("/api/v1/shelter/employees", headers=api.h(pers), params={"q": "3578000000000001"}).json()["items"]) == 1


def test_masked_values_never_overwrite_real_data(api):
    owner = api.owner()
    emp = api.employee(owner, nik="3578000000000001", bank_account_number="1234567890")
    masked = api.c.get(f"/api/v1/shelter/employees/{emp}", headers=api.h(owner)).json()
    r = api.c.patch(f"/api/v1/shelter/employees/{emp}", headers=api.h(owner),
                    json={"employee_name": "Budi S", "nik": masked["nik"], "bank_account_number": masked["bank_account_number"]})
    assert r.status_code == 200, r.text
    full = api.c.get(f"/api/v1/shelter/employees/{emp}", headers=api.h(owner), params={"reveal": 1}).json()
    assert full["nik"] == "3578000000000001" and full["bank_account_number"] == "1234567890" and full["employee_name"] == "Budi S"


def test_export_full_needs_sensitive_edit_and_second_person(api):
    owner = api.owner()
    emp = api.employee(owner, nik="3578000000000001")
    # Tanpa penyetuju lain → langsung (dicatat), file data penuh
    r = api.c.post("/api/v1/export", headers=api.h(owner), json={"scope": "employees", "ids": [emp], "full": True})
    assert r.status_code == 200 and r.headers["content-type"].startswith("application/vnd.openxml")
    assert api.audit(owner, action="change_applied_direct")
    # Personalia hanya "Data penting: Lihat" → ekspor penuh ditolak, ekspor tersamar boleh
    _, pers = api.user(owner, "rina", "personalia")
    assert api.c.post("/api/v1/export", headers=api.h(pers), json={"scope": "employees", "ids": [emp], "full": True}).status_code == 403
    assert api.c.post("/api/v1/export", headers=api.h(pers), json={"scope": "employees", "ids": [emp]}).status_code == 200
    # Ada Relation Officer kedua → pemilik harus menunggu persetujuan
    ro_id, ro = api.user(owner, "andi", "relation_officer")
    r = api.c.post("/api/v1/export", headers=api.h(owner), json={"scope": "employees", "ids": [emp], "full": True, "format": "pdf"})
    assert r.status_code == 202, r.text
    rid = r.json()["request_id"]
    assert api.c.get(f"/api/v1/export/requests/{rid}/download", headers=api.h(owner)).status_code == 409
    assert api.c.post(f"/api/v1/approvals/requests/{rid}/decide", headers=api.h(owner), json={"decision": "approve"}).status_code == 403
    assert api.c.post(f"/api/v1/approvals/requests/{rid}/decide", headers=api.h(ro), json={"decision": "approve"}).status_code == 200
    d = api.c.get(f"/api/v1/export/requests/{rid}/download", headers=api.h(owner))
    assert d.status_code == 200 and d.content.startswith(b"%PDF")
    assert api.c.get(f"/api/v1/export/requests/{rid}/download", headers=api.h(ro)).status_code == 404  # hanya pengaju
    notes = api.c.get("/api/v1/notifications", headers=api.h(owner)).json()
    assert any("disetujui" in n["title"] for n in notes["items"])


def test_matrix_controls_bpjs_import_and_blacklist(api):
    owner = api.owner()
    _, bp = api.user(owner, "tim.bpjs", "bpjs")
    _, pers = api.user(owner, "rina", "personalia")
    from conftest import xlsx_bytes
    f = {"file": ("u.xlsx", xlsx_bytes("data_upah", [["NIK", "KPJ"], ["3578000000000001", "12345678901"]]), "application/octet-stream")}
    assert api.c.post("/api/v1/shelter/employees/import-bpjs-kpj", headers=api.h(pers), files=f, data={"dry_run": "true"}).status_code == 403
    assert api.c.post("/api/v1/shelter/employees/import-bpjs-kpj", headers=api.h(bp), files=f, data={"dry_run": "true"}).status_code == 200
    # Matriks dicabut → Tim BPJS ditolak (bukan aturan tertulis di kode lagi)
    api.set_matrix(owner, "bpjs", bpjs="view")
    assert api.c.post("/api/v1/shelter/employees/import-bpjs-kpj", headers=api.h(bp), files=f, data={"dry_run": "true"}).status_code == 403
    # Blacklist: personalia boleh mengajukan, tidak boleh mencabut
    emp = api.employee(owner, nik="3578000000000002")
    api.approvals_off(owner)
    r = api.c.patch(f"/api/v1/shelter/employees/{emp}", headers=api.h(pers), json={"employment_status": "blacklist", "status_note": "mencuri"})
    assert r.status_code == 200 and r.json()["employment_status"] == "blacklist"
    r = api.c.patch(f"/api/v1/shelter/employees/{emp}", headers=api.h(pers), json={"employment_status": "aktif"})
    assert r.status_code == 403
    api.set_matrix(owner, "personalia", blacklist="edit")
    _, pers2 = api.user(owner, "rina2", "personalia")
    assert api.c.patch(f"/api/v1/shelter/employees/{emp}", headers=api.h(pers2), json={"employment_status": "aktif"}).status_code == 200
