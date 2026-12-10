"""V57 — laporan lintas modul, jumlah karyawan per site, rekening lintas modul, riwayat penempatan."""


def ok(r, code=200):
    assert r.status_code == code, r.text
    return r.json()


def test_reports_overview_money_and_people(api):
    o = api.owner(); h = api.h(o)
    m = api.main
    period = m._months_back(1)[0]
    ok(api.c.post("/api/v1/shelter/module-summary", headers=h, json={"module": "jnt", "replace": True, "items": [
        {"key": "p1", "name": "BYD", "period": period, "site": "BYD", "hc": 10, "upah": 1000, "tagihan": 1500}]}))
    ok(api.c.post("/api/v1/shelter/module-summary", headers=h, json={"module": "absensi", "replace": True, "items": [
        {"key": "g1", "name": "GW A", "period": period, "site": "GW SEA", "hc": 4, "upah": 500, "tagihan": 800}]}))
    # proyek dihapus dari modul -> riwayat tetap ada
    ok(api.c.post("/api/v1/shelter/module-summary", headers=h, json={"module": "jnt", "replace": True, "items": []}))
    api.employee(o, employee_name="Ani", site_name="BYD", join_date=period + "-02")
    rep = ok(api.c.get("/api/v1/reports/overview?months=3", headers=h))
    rows = {(r["site"], r["period"]): r for r in rep["money"]["rows"]}
    assert rows[("BYD", period)]["tagihan"] == 1500 and rows[("GW SEA", period)]["upah"] == 500
    assert rep["money"]["totals"][-1]["tagihan"] == 2300
    ppl = {(r["site"], r["period"]): r for r in rep["people"]["rows"]}
    assert ppl[("BYD", period)]["masuk"] == 1 and ppl[("BYD", period)]["aktif"] == 1
    m.daily_snapshot()
    rep2 = ok(api.c.get("/api/v1/reports/overview?months=1", headers=h))
    assert rep2["people"]["rows"][0]["sumber"] == "snapshot"


def test_bank_lookup_and_placements(api):
    o = api.owner(); h = api.h(o)
    api.approvals_off(o)
    eid = api.employee(o, employee_name="Siti Aminah", site_name="BYD", nik="3201010101010001",
                       bank_name="BCA", bank_account_number="1234567890", bank_account_holder="Siti Aminah")
    res = ok(api.c.post("/api/v1/shelter/module-bank-lookup", headers=h, json={"people": [
        {"key": "a", "name": "siti aminah", "site": "BYD"}, {"key": "b", "name": "Tidak Ada"}]}))["items"]
    assert len(res) == 1 and res[0]["key"] == "a" and res[0]["rek"] == "1234567890" and res[0]["employee_id"] == eid
    ok(api.c.patch(f"/api/v1/shelter/employees/{eid}", headers=h, json={"site_name": "Leno"}))
    pl = ok(api.c.get(f"/api/v1/shelter/employees/{eid}/placements", headers=h))
    assert [p["site"] for p in pl["periods"]] == ["BYD", "Leno"] and pl["periods"][-1]["current"]
    # akun tanpa izin Data penting tidak boleh melihat rekening
    _, t = api.user(o, "bpjsuser", "bpjs")
    assert api.c.post("/api/v1/shelter/module-bank-lookup", headers=api.h(t), json={"people": []}).status_code == 403
