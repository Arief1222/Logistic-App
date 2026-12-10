"""V57 — cadangan database & ringkasan harian."""
import io
import json
import zipfile


def ok(r, code=200):
    assert r.status_code == code, r.text
    return r.json()


def test_backup_create_list_download_and_owner_only(api, tmp_path):
    o = api.owner(); h = api.h(o)
    api.employee(o, nik="3578000000000001")
    assert any(a["key"] == "backup_old" for a in ok(api.c.get("/api/v1/shelter/dashboard/summary", headers=h))["attention"])
    b = ok(api.c.post("/api/v1/admin/backups", headers=h))
    assert b["name"].endswith(".zip")
    lst = ok(api.c.get("/api/v1/admin/backups", headers=h))
    assert lst["items"][0]["name"] == b["name"] and lst["last"]["name"] == b["name"]
    r = api.c.get(f"/api/v1/admin/backups/{b['name']}", headers=h)
    assert r.status_code == 200
    with zipfile.ZipFile(io.BytesIO(r.content)) as z:  # V61: cadangan PostgreSQL (manifest + data per tabel)
        manifest = json.loads(z.read("manifest.json"))
        assert manifest["format"] == "shelter-pg-1" and manifest["tables"]["employees"]["rows"] == 1
        assert b"3578000000000001" in z.read("data/employees.tsv")
    assert api.c.get("/api/v1/admin/backups/../shelter.db", headers=h).status_code == 404
    assert not any(a["key"] == "backup_old" for a in ok(api.c.get("/api/v1/shelter/dashboard/summary", headers=h))["attention"])
    _, ro = api.user(o, "andi", "relation_officer")
    assert api.c.post("/api/v1/admin/backups", headers=api.h(ro)).status_code == 403


def test_digest_settings_preview_and_wa(api, monkeypatch):
    o = api.owner(); h = api.h(o)
    a = api.employee(o, nik="3578000000000001", employee_name="Abdul")
    ok(api.c.post(f"/api/v1/pkwt/{a}/contracts", headers=h, data={"link_url": "https://drive.google.com/file/d/X1aaaaaaaaaa/view",
                                                                   "start_date": "2025-01-01", "end_date": "2025-12-31"}))
    assert api.c.put("/api/v1/auth/digest", headers=h, json={"digest_email": True}).status_code == 400   # belum ada email
    assert api.c.put("/api/v1/auth/digest", headers=h, json={"wa_number": "12"}).status_code == 400
    ok(api.c.put("/api/v1/auth/digest", headers=h, json={"digest_wa": True, "wa_number": "0812-3456-7890"}))
    d = ok(api.c.get("/api/v1/auth/digest", headers=h))
    assert d["digest_wa"] and "Abdul" in d["preview"] and "Mendesak: 1" in d["preview"]
    sent = []
    monkeypatch.setattr(api.main, "send_wa_template", lambda to, params: (sent.append((to, params)) or (True, "")))
    r = ok(api.c.post("/api/v1/admin/digest/run", headers=h))
    assert r == {"users": 1, "sent": 1, "failed": 0}
    assert sent[0][0] == "6281234567890" and sent[0][1][1] == "1"
    # V58 (B13): isi ringkasan dipilih per pengguna
    assert api.c.put("/api/v1/auth/digest", headers=h, json={"topics": ["asal"]}).status_code == 400
    ok(api.c.put("/api/v1/auth/digest", headers=h, json={"topics": ["bpjs"]}))
    d = ok(api.c.get("/api/v1/auth/digest", headers=h))
    assert d["topics"] == ["bpjs"] and "Abdul" not in d["preview"] and "Mendesak: 0" in d["preview"] and "Topik: BPJS" in d["preview"]
    ok(api.c.put("/api/v1/auth/digest", headers=h, json={"topics": ["kontrak", "merah"]}))
    d = ok(api.c.get("/api/v1/auth/digest", headers=h))
    assert "Abdul" in d["preview"] and "Mendesak: 1" in d["preview"]


def test_restore_backup_from_dashboard(api):
    """V58: pulihkan cadangan — wajib konfirmasi, database saat ini dicadangkan dulu, data kembali seperti saat dicadangkan."""
    o = api.owner(); h = api.h(o)
    api.employee(o, employee_name="Sebelum")
    b = api.c.post("/api/v1/admin/backups", headers=h).json()["name"]
    api.employee(o, employee_name="Sesudah")
    assert api.c.post(f"/api/v1/admin/backups/{b}/restore", headers=h, json={"confirm": "salah"}).status_code == 400
    _, t = api.user(o, "staf", "personalia")
    assert api.c.post(f"/api/v1/admin/backups/{b}/restore", headers=api.h(t), json={"confirm": b}).status_code == 403
    r = api.c.post(f"/api/v1/admin/backups/{b}/restore", headers=h, json={"confirm": b})
    assert r.status_code == 200, r.text
    assert r.json()["safety_backup"].startswith("shelter-")
    o2 = api.login("boss")
    names = {x["employee_name"] for x in api.c.get("/api/v1/shelter/employees", headers=api.h(o2)).json()["items"]}
    assert names == {"Sebelum"}
