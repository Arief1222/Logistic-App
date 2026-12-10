"""V57 — registri invoice, status bayar, piutang, peringatan telat."""


def ok(r, code=200):
    assert r.status_code == code, r.text
    return r.json()


def test_invoice_number_status_and_overdue(api):
    o = api.owner(); h = api.h(o)
    ok(api.c.put("/api/v1/invoices/settings", headers=h, json={"next_seq": 7, "due_days": 14}))
    base = {"module": "jnt", "project_key": "p1", "project_name": "BYD", "site": "BYD", "period": "2026-01", "part": "", "client": "PT BYD", "amount": 1000000,
            "issued_at": "2026-02-02"}
    a = ok(api.c.post("/api/v1/invoices", headers=h, json=base))["invoice"]
    assert a["number"] == "INV/0007/SIG/II/2026" and a["due_date"] == "2026-02-16" and a["state"] == "draft"
    again = ok(api.c.post("/api/v1/invoices", headers=h, json={**base, "amount": 1200000}))
    assert again["created"] is False and again["invoice"]["amount"] == 1200000 and again["invoice"]["number"] == a["number"]
    b = ok(api.c.post("/api/v1/invoices", headers=h, json={**base, "project_key": "p2", "project_name": "Leno", "site": "Leno", "client": "PT Leno"}))["invoice"]
    assert b["number"].startswith("INV/0008/")
    s = ok(api.c.patch(f"/api/v1/invoices/{a['id']}", headers=h, json={"status": "sent", "sent_at": "2026-02-02"}))["invoice"]
    assert s["state"] == "overdue" and s["days_overdue"] > 0
    al = ok(api.c.get("/api/v1/alerts", headers=h))
    assert any(i["key"] == "invoice_overdue" for x in al["items"] for i in x["issues"])
    p = ok(api.c.patch(f"/api/v1/invoices/{a['id']}", headers=h, json={"status": "paid", "paid_at": "2026-03-01"}))["invoice"]
    assert p["state"] == "paid" and p["paid_amount"] == 1200000 and p["outstanding"] == 0
    lst = ok(api.c.get("/api/v1/invoices", headers=h))
    assert {c["client"] for c in lst["clients"]} == {"PT BYD", "PT Leno"} and lst["totals"]["outstanding"] == 1000000
    assert api.c.patch(f"/api/v1/invoices/{b['id']}", headers=h, json={"void": True}).status_code == 400
    ok(api.c.patch(f"/api/v1/invoices/{b['id']}", headers=h, json={"void": True, "note": "salah klien"}))
    assert ok(api.c.get("/api/v1/invoices", headers=h))["totals"]["outstanding"] == 0
    # proyek bernomor tidak lagi "invoice belum dibuat"
    ok(api.c.post("/api/v1/shelter/module-summary", headers=h, json={"module": "jnt", "replace": True, "items": [
        {"key": "p1", "name": "BYD", "period": "2026-01", "site": "BYD", "end": "2026-02-01", "tagihan": 5}]}))
    assert not [x for x in ok(api.c.get("/api/v1/alerts", headers=h))["items"] if x["menu"] == "scm"]
