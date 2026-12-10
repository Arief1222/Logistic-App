"""V54 — Master Data, BPJS, PKWT, PKHL."""
import uuid
from datetime import datetime, timedelta

from conftest import xlsx_bytes


def ok(r, code=200):
    assert r.status_code == code, r.text
    return r.json() if r.headers.get("content-type", "").startswith("application/json") else r


def test_nik_unique_and_namesakes(api):
    owner = api.owner(); h = api.h(owner)
    a = api.employee(owner, employee_name="Agus", company_name="shelter", nik="3578000000000001")
    b = api.employee(owner, employee_name="Agus", company_name="shelter", nik="3578000000000002")  # nama sama, NIK beda → boleh
    assert a != b
    r = api.c.post("/api/v1/shelter/employees", headers=h, json={"employee_name": "Agus", "company_name": "shelter"})
    assert r.status_code == 409 and r.json()["code"] == "same_name"
    ok(api.c.post("/api/v1/shelter/employees", headers=h, json={"employee_name": "Agus", "company_name": "shelter", "confirm_same_name": True}))
    # update ke NIK yang sudah dipakai → ditolak
    r = api.c.patch(f"/api/v1/shelter/employees/{b}", headers=h, json={"nik": "3578000000000001"})
    assert r.status_code == 409
    with api.main.db() as conn:
        try:
            conn.execute("UPDATE employees SET nik='3578000000000001' WHERE id=?", (b,))
            raise AssertionError("indeks unik NIK tidak aktif")
        except api.main.dbapi.IntegrityError:
            pass


def test_sensitive_change_needs_second_person_and_history(api):
    owner = api.owner(); h = api.h(owner)
    _, ro = api.user(owner, "andi", "relation_officer")
    emp = api.employee(owner, nik="3578000000000001", bank_name="BCA", bank_account_number="1111111111", phone_number="0811111111")
    r = ok(api.c.patch(f"/api/v1/shelter/employees/{emp}", headers=h,
                       json={"nik": "3578000000000009", "bank_account_number": "2222222222", "phone_number": "0822222222"}))
    assert r["pending_approval"] and r["phone_number"].endswith("2222")  # HP langsung, NIK & rekening menunggu
    full = ok(api.c.get(f"/api/v1/shelter/employees/{emp}", headers=h, params={"reveal": 1}))
    assert full["nik"] == "3578000000000001" and full["bank_account_number"] == "1111111111"
    inbox = ok(api.c.get("/api/v1/approvals", headers=api.h(ro)))
    item = next(i for i in inbox["items"] if i["kind"] == "employee_change")
    assert item["can_decide"] and set(item["preview"]["fields"]) == {"nik", "bank_name", "bank_account_number", "bank_account_holder"}
    ok(api.c.post(f"/api/v1/approvals/requests/{item['id']}/decide", headers=api.h(ro), json={"decision": "approve", "note": "cek KTP"}))
    full = ok(api.c.get(f"/api/v1/shelter/employees/{emp}", headers=h, params={"reveal": 1}))
    assert full["nik"] == "3578000000000009" and full["bank_account_number"] == "2222222222"
    hist = ok(api.c.get(f"/api/v1/shelter/employees/{emp}/history", headers=h))["items"]
    actions = [x["action"] for x in hist]
    assert "sensitive_change" in actions and "created" in actions
    nik_change = next(x for x in hist if x["action"] == "sensitive_change")["changes"]["nik"]
    assert nik_change[0].endswith("0001") and "3578" not in nik_change[0]  # disamarkan tanpa reveal
    hist_full = ok(api.c.get(f"/api/v1/shelter/employees/{emp}/history", headers=h, params={"reveal": 1}))["items"]
    assert next(x for x in hist_full if x["action"] == "sensitive_change")["changes"]["nik"] == ["3578000000000001", "3578000000000009"]


def test_blacklist_allow_once_and_lift(api):
    owner = api.owner(); h = api.h(owner); api.approvals_off(owner)
    emp = api.employee(owner, nik="3578000000000001", employee_name="Joko")
    ok(api.c.patch(f"/api/v1/shelter/employees/{emp}", headers=h, json={"employment_status": "blacklist", "status_note": "kasus"}))
    r = api.c.post("/api/v1/shelter/employees", headers=h, json={"employee_name": "Joko", "nik": "3578000000000001", "phone_number": "0812345678"})
    assert r.status_code == 202 and r.json()["held"]
    rev = ok(api.c.get("/api/v1/shelter/employee-reviews", headers=h))["items"][0]
    ok(api.c.post(f"/api/v1/shelter/employee-reviews/{rev['id']}/decide", headers=h, json={"decision": "approve_once", "note": "izin proyek X"}))
    e = ok(api.c.get(f"/api/v1/shelter/employees/{emp}", headers=h, params={"reveal": 1}))
    assert e["employment_status"] == "blacklist" and e["phone_number"] == "0812345678"
    # Namesake ber-NIK lain tidak ikut ditahan
    ok(api.c.post("/api/v1/shelter/employees", headers=h, json={"employee_name": "Joko", "nik": "3578000000000002", "confirm_same_name": True}))
    api.c.post("/api/v1/shelter/employees", headers=h, json={"employee_name": "Joko", "nik": "3578000000000001"})
    rev = ok(api.c.get("/api/v1/shelter/employee-reviews", headers=h))["items"][0]
    ok(api.c.post(f"/api/v1/shelter/employee-reviews/{rev['id']}/decide", headers=h, json={"decision": "lift", "note": "sudah selesai"}))
    assert ok(api.c.get(f"/api/v1/shelter/employees/{emp}", headers=h))["employment_status"] == "aktif"


def test_sync_conflicts_persist_and_audit(api):
    owner = api.owner(); h = api.h(owner)
    api.employee(owner, employee_name="Sari", nik="")
    api.c.post("/api/v1/shelter/employees", headers=h, json={"employee_name": "Sari", "company_name": "lain"})
    payload = {"source": "jnt-cargo", "items": [{"employee_name": "Sari", "site_name": "GW SEA"}, {"employee_name": "Baru", "nik": "3578000000000005"}]}
    r = ok(api.c.post("/api/v1/shelter/module-employees/sync", headers=h, json=payload))
    assert r["created"] == 1 and r["conflict_total"] == 1 and r["conflict_store"]["open"] == 1
    conflicts = ok(api.c.get("/api/v1/shelter/sync-conflicts", headers=h))["items"]
    assert conflicts[0]["name"] == "Sari"
    assert api.audit(owner, action="employees_synced")
    ok(api.c.patch(f"/api/v1/shelter/sync-conflicts/{conflicts[0]['id']}", headers=h, json={"status": "dismissed", "note": "dicek"}))
    assert ok(api.c.get("/api/v1/shelter/sync-conflicts", headers=h))["items"] == []
    hist = ok(api.c.get(f"/api/v1/shelter/employees/{r and ok(api.c.get('/api/v1/shelter/employees', headers=h, params={'q': 'Baru'}))['items'][0]['id']}/history", headers=h))
    assert hist["items"][0]["action"] == "created"


def test_import_employees_preview_then_apply(api):
    owner = api.owner(); h = api.h(owner)
    tpl = api.c.get("/api/v1/shelter/employee-import-template.xlsx", headers=h)
    assert tpl.status_code == 200 and tpl.content[:2] == b"PK"
    data = xlsx_bytes("KARYAWAN", [["Nama", "NIK", "Posisi", "Site", "Tanggal Lahir", "No BPJS"],
                                   ["Ani", "3578000000000011", "PHL", "GW SUB", "31/01/1995", "12345678901"],
                                   ["Beni", "12", "Reguler", "", "", ""], ["", "3578000000000013", "", "", "", ""]])
    f = {"file": ("k.xlsx", data, "application/octet-stream")}
    prev = ok(api.c.post("/api/v1/shelter/employees/import", headers=h, files=f, data={"dry_run": "true"}))
    assert prev["summary"]["create"] == 2 and prev["summary"]["invalid"] == 1
    assert ok(api.c.get("/api/v1/shelter/employees", headers=h))["items"] == []  # pratinjau tidak menyimpan
    res = ok(api.c.post("/api/v1/shelter/employees/import", headers=h, files=f, data={"dry_run": "false"}))
    assert res["applied"] and res["created"] == 2
    ani = ok(api.c.get("/api/v1/shelter/employees", headers=h, params={"q": "Ani"}))["items"][0]
    full = ok(api.c.get(f"/api/v1/shelter/employees/{ani['id']}", headers=h, params={"reveal": 1}))
    assert full["date_of_birth"] == "1995-01-31" and full["bpjs_number"] == "12345678901" and full["site_name"] == "GW SUB"


def test_merge_duplicates(api):
    owner = api.owner(); h = api.h(owner)
    a = api.employee(owner, employee_name="Dodi", nik="3578000000000001")
    b = api.employee(owner, employee_name="Dodi S", phone_number="0812000000", confirm_same_name=True)
    with api.main.db() as conn:
        conn.execute("""INSERT INTO pkwt_contracts(id,employee_id,link_url,created_at,updated_at) VALUES(?,?,?,?,?)""",
                     (str(uuid.uuid4()), b, "https://x/y", "2026-01-01", "2026-01-01"))
    assert ok(api.c.post("/api/v1/shelter/employees/merge", headers=h, json={"keep_id": a, "merge_id": b}))["filled"] == ["phone_number"]
    assert api.c.get(f"/api/v1/shelter/employees/{b}", headers=h).status_code == 404
    assert ok(api.c.get(f"/api/v1/pkwt/{a}/contracts", headers=h))["items"][0]["link_url"] == "https://x/y"
    c = api.employee(owner, employee_name="Eko", nik="3578000000000003")
    assert api.c.post("/api/v1/shelter/employees/merge", headers=h, json={"keep_id": a, "merge_id": c}).status_code == 409


def test_bpjs_menu_validation_and_import(api):
    owner = api.owner(); h = api.h(owner)
    _, pers = api.user(owner, "rina", "personalia")
    _, bp = api.user(owner, "tim.bpjs", "bpjs")
    emp = api.employee(owner, nik="3578000000000001")
    other = api.employee(owner, employee_name="Lain", nik="3578000000000002")
    assert api.c.put(f"/api/v1/bpjs/{emp}", headers=api.h(pers), json={"bpjs_number": "12345678901"}).status_code == 403
    assert api.c.patch(f"/api/v1/shelter/employees/{emp}", headers=api.h(pers), json={"bpjs_number": "12345678901"}).status_code == 403
    assert api.c.put(f"/api/v1/bpjs/{emp}", headers=api.h(bp), json={"bpjs_number": "123"}).status_code == 400
    ok(api.c.put(f"/api/v1/bpjs/{emp}", headers=api.h(bp), json={"bpjs_number": "12345678901"}))
    assert api.c.put(f"/api/v1/bpjs/{other}", headers=api.h(bp), json={"bpjs_number": "12345678901"}).status_code == 409
    # Impor: pratinjau menunjukkan ganti / tidak terdaftar / KPJ dipakai orang lain / tidak valid
    rows = [["NIK", "KPJ"], ["3578000000000001", "98765432109"], ["3578000000000009", "11111111111"],
            ["3578000000000002", "98765432109"], ["3578000000000003", "12"]]
    f = {"file": ("u.xlsx", xlsx_bytes("data_upah", rows), "application/octet-stream")}
    prev = ok(api.c.post("/api/v1/shelter/employees/import-bpjs-kpj", headers=api.h(bp), files=f, data={"dry_run": "true"}))
    assert prev["summary"]["replace"] == 1 and prev["summary"]["invalid"] == 1 and prev["summary"]["conflict"] == 1 and prev["summary"]["unmatched"] == 1
    assert "98765" not in str(prev["rows"])  # KPJ disamarkan di pratinjau
    res = api.c.post("/api/v1/shelter/employees/import-bpjs-kpj", headers=api.h(bp), files=f, data={"dry_run": "false"})
    assert res.status_code == 202  # ada penyetuju lain (akun kunci)
    rid = res.json()["request_id"]
    ok(api.c.post(f"/api/v1/approvals/requests/{rid}/decide", headers=h, json={"decision": "approve"}))
    full = ok(api.c.get(f"/api/v1/shelter/employees/{emp}", headers=h, params={"reveal": 1}))
    assert full["bpjs_number"] == "98765432109"
    hist = ok(api.c.get(f"/api/v1/shelter/employees/{emp}/history", headers=h, params={"reveal": 1}))["items"]
    assert ["12345678901", "98765432109"] in [x["changes"].get("bpjs_number") for x in hist]
    orphans = ok(api.c.get("/api/v1/bpjs/check", headers=h))["orphans"]
    assert len(orphans) == 1


def test_bpjs_reminders(api):
    owner = api.owner(); h = api.h(owner); api.approvals_off(owner)
    a = api.employee(owner, employee_name="Lama", join_date="2025-01-01")
    b = api.employee(owner, employee_name="Keluar", nik="3578000000000002", bpjs_number="12345678901")
    ok(api.c.patch(f"/api/v1/shelter/employees/{b}", headers=h, json={"employment_status": "resign", "status_note": "pindah"}))
    rem = ok(api.c.get("/api/v1/bpjs/reminders", headers=h))
    assert [x["id"] for x in rem["no_bpjs"]] == [a] and [x["id"] for x in rem["to_deactivate"]] == [b]
    ok(api.c.patch(f"/api/v1/bpjs/{b}/status", headers=h, json={"status": "nonaktif"}))
    assert ok(api.c.get("/api/v1/bpjs/reminders", headers=h))["to_deactivate"] == []


def test_pkwt_contract_history_alerts_and_type_change(api):
    owner = api.owner(); h = api.h(owner)
    emp = api.employee(owner, nik="3578000000000001")
    today = datetime.now().date()
    ok(api.c.post(f"/api/v1/pkwt/{emp}/contracts", headers=h, data={"link_url": "https://drive/a", "contract_number": "PKWT-1",
                                                                   "start_date": "2020-01-01", "end_date": "2023-12-31"}))
    ok(api.c.post(f"/api/v1/pkwt/{emp}/contracts", headers=h, data={"link_url": "https://drive/b", "contract_number": "PKWT-2",
                                                                   "start_date": "2024-01-01", "end_date": str(today + timedelta(days=10))}))
    pdf = {"file": ("k.pdf", b"%PDF-1.4 kontrak", "application/pdf")}
    r = api.c.post(f"/api/v1/pkwt/{emp}/contracts", headers=h, files=pdf, data={"contract_number": "PKWT-3", "start_date": "2026-01-01", "end_date": "2026-01-02"})
    assert r.status_code == 200, r.text
    lst = ok(api.c.get(f"/api/v1/pkwt/{emp}/contracts", headers=h))
    assert len(lst["items"]) == 3 and lst["summary"]["contract_number"] == "PKWT-2"
    alerts = lst["summary"]["alerts"]
    assert "soon" in alerts and "limit_exceeded" in alerts or "limit_near" in alerts
    assert "compensation_due" in alerts
    c1 = next(x for x in lst["items"] if x["contract_number"] == "PKWT-1")
    ok(api.c.patch(f"/api/v1/pkwt/contracts/{c1['id']}", headers=h, json={"compensation_amount": 5000000, "compensation_paid_at": "2024-01-05"}))
    pdfc = next(x for x in lst["items"] if x["contract_number"] == "PKWT-3")
    d = api.c.get(f"/api/v1/pkwt/contracts/{pdfc['id']}/file", headers=h)
    assert d.status_code == 200 and d.content.startswith(b"%PDF")
    assert api.audit(owner, action="pkwt_downloaded")
    # PUT lama tidak menimpa: tautan baru = kontrak baru; kosongkan = hapus sementara & bisa dipulihkan
    ok(api.c.put(f"/api/v1/pkwt/{emp}", headers=h, json={"link_url": "https://drive/c"}))
    assert len(ok(api.c.get(f"/api/v1/pkwt/{emp}/contracts", headers=h))["items"]) == 4
    assert api.c.put(f"/api/v1/pkwt/{emp}", headers=h, json={"link_url": "https://drive/ c"}).status_code == 400
    ok(api.c.put(f"/api/v1/pkwt/{emp}", headers=h, json={"link_url": ""}))
    all_items = ok(api.c.get(f"/api/v1/pkwt/{emp}/contracts", headers=h, params={"include_deleted": 1}))["items"]
    deleted = [x for x in all_items if x["is_deleted"]]
    assert len(deleted) == 1
    ok(api.c.post(f"/api/v1/pkwt/contracts/{deleted[0]['id']}/restore", headers=h))
    overview = ok(api.c.get("/api/v1/pkwt", headers=h, params={"status": "soon"}))
    assert overview["soon"] >= 0 and "remind_days" in overview
    # Ganti posisi Reguler→PHL dengan PKWT → wajib konfirmasi; lalu muncul di "tidak sesuai posisi"
    r = api.c.patch(f"/api/v1/shelter/employees/{emp}", headers=h, json={"employment_type": "PHL"})
    assert r.status_code == 409 and r.json()["code"] == "type_change_docs"
    ok(api.c.patch(f"/api/v1/shelter/employees/{emp}", headers=h, json={"employment_type": "PHL", "confirm_type_change": True}))
    chk = ok(api.c.get("/api/v1/pkwt/check", headers=h))
    assert [x["id"] for x in chk["mismatch"]] == [emp]
    und = api.employee(owner, employee_name="Belum", employment_type="Belum ditentukan")
    assert und in [x["id"] for x in ok(api.c.get("/api/v1/pkhl/check", headers=h))["undetermined"]]


def test_pkwt_import_preview_with_dates(api):
    owner = api.owner(); h = api.h(owner); api.approvals_off(owner)
    emp = api.employee(owner, nik="3578000000000001")
    rows = [["NIK", "Link PDF PKWT", "Nomor PKWT", "Tanggal Mulai", "Tanggal Berakhir"],
            ["3578000000000001", "https://d/1", "A-1", "01/01/2026", "31/12/2026"],
            ["3578000000000002", "https://d/2", "", "", ""], ["3578000000000003", "https://d/ 3", "", "", ""]]
    f = {"file": ("p.xlsx", xlsx_bytes("LOG_PKWT", rows), "application/octet-stream")}
    prev = ok(api.c.post("/api/v1/pkwt/import", headers=h, files=f, data={"dry_run": "true"}))
    assert prev["summary"] == {"new": 1, "add": 0, "update": 0, "unchanged": 0, "unmatched": 1, "conflict": 0, "invalid": 1}
    res = ok(api.c.post("/api/v1/pkwt/import", headers=h, files=f, data={"dry_run": "false"}))
    assert res["updated"] == 1
    c = ok(api.c.get(f"/api/v1/pkwt/{emp}/contracts", headers=h))["items"][0]
    assert (c["contract_number"], c["start_date"], c["end_date"]) == ("A-1", "2026-01-01", "2026-12-31")


def test_pkhl_single_rules_dates_restore_and_21_days(api):
    owner = api.owner(); h = api.h(owner)
    reg = api.employee(owner, nik="3578000000000001")
    phl = api.employee(owner, employee_name="Harian", nik="3578000000000002", employment_type="PHL")
    # Form Master Data memakai aturan yang sama dengan halaman PKHL
    assert api.c.post("/api/v1/shelter/pkhl-documents", headers=h, data={"employee_id": reg, "link_url": "https://d/x"}).status_code == 400
    assert api.c.post("/api/v1/shelter/pkhl-documents", headers=h, data={"employee_id": phl, "link_url": "http://d/x"}).status_code == 400
    _, pers = api.user(owner, "rina", "personalia")  # employees:edit tetapi PKHL: none
    assert api.c.post("/api/v1/shelter/pkhl-documents", headers=api.h(pers), data={"employee_id": phl, "link_url": "https://d/x"}).status_code == 403
    soon = (datetime.now().date() + timedelta(days=5)).isoformat()
    ok(api.c.put(f"/api/v1/pkhl/{phl}", headers=h, json={"link_url": "https://d/1", "valid_from": "2026-01-01", "valid_until": soon}))
    ok(api.c.post("/api/v1/shelter/pkhl-documents", headers=h, data={"employee_id": phl, "link_url": "https://d/0",
                                                                     "valid_from": "2025-01-01", "valid_until": "2025-06-30"}))
    ov = ok(api.c.get("/api/v1/pkhl", headers=h))
    item = ov["items"][0]
    assert item["pkhl"]["link_url"] == "https://d/1" and item["pkhl"]["state"] == "soon" and ov["soon"] == 1  # berlaku menurut masa, bukan tanggal unggah
    docs = ok(api.c.get("/api/v1/shelter/pkhl-documents", headers=h, params={"employee_id": phl}))["items"]
    ok(api.c.delete(f"/api/v1/shelter/pkhl-documents/{docs[0]['id']}", headers=h))
    assert "Harian" in str(api.audit(owner, action="pkhl_deleted")[0]["detail"])
    ok(api.c.post(f"/api/v1/shelter/pkhl-documents/{docs[0]['id']}/restore", headers=h))
    r = api.c.get(f"/api/v1/shelter/pkhl-documents/{docs[0]['id']}/file", headers=h)
    assert r.status_code == 200 and api.audit(owner, action="pkhl_downloaded")


def test_site_scope_limits_employee_data(api):
    owner = api.owner(); h = api.h(owner)
    a = api.employee(owner, employee_name="Sea", site_name="GW SEA", nik="3578000000000001")
    b = api.employee(owner, employee_name="Sub", site_name="GW SUB", nik="3578000000000002")
    _, pers = api.user(owner, "rina", "personalia", site_scope=["GW SEA"])
    names = [x["employee_name"] for x in ok(api.c.get("/api/v1/shelter/employees", headers=api.h(pers)))["items"]]
    assert names == ["Sea"]
    assert api.c.get(f"/api/v1/shelter/employees/{b}", headers=api.h(pers)).status_code == 404
    assert api.c.patch(f"/api/v1/shelter/employees/{b}", headers=api.h(pers), json={"employee_name": "X"}).status_code == 404
    assert api.c.patch(f"/api/v1/shelter/employees/{a}", headers=api.h(pers), json={"site_name": "GW SUB"}).status_code == 403
    r = api.c.post("/api/v1/shelter/employees", headers=api.h(pers), json={"employee_name": "Baru", "site_name": "GW SUB"})
    assert r.status_code == 403
    sites = ok(api.c.get("/api/v1/shelter/employee-sites", headers=api.h(pers)))
    assert [s["name"] for s in sites["items"]] == ["GW SEA"]
    assert api.c.post("/api/v1/shelter/employee-sites", headers=api.h(pers), json={"name": "Baru"}).status_code == 403
    rev = ok(api.c.post("/api/v1/employees/reveal", headers=api.h(pers), json={"employee_ids": [a, b]}))
    assert list(rev["employees"]) == [a]
