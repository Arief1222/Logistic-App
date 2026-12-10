"""V58 — Proyek GW & SCM per baris: pemindahan data lama, baca-ulang identik, Master Data sebagai sumber, batas site."""
import base64
import json
import os
from datetime import date, timedelta


def ok(r, code=200):
    assert r.status_code == code, r.text
    return r.json()


TODAY = date.today()
D1 = (TODAY - timedelta(days=1)).isoformat()
D2 = (TODAY - timedelta(days=2)).isoformat()
MON = D1[:7]

GW_MASTER = {"n": 1, "list": [{"nik": "3578000000000001", "nama": "ANDI", "hp": "", "tipe": "REGULER", "doj": D2, "catatan": ""},
                              {"nik": "P-01", "nama": "BUDI PHL", "hp": "0812", "tipe": "PHL", "doj": D2, "catatan": "", "bank": "BRI", "rek": "11", "atas": "BUDI"}]}
GW_DAY = {"e": [["3578000000000001", "07:01", "R"], ["P-01", "07:05", "P", "MALAM"]]}
GW_MONTH = {"days": {}, "sh": 1, "ov": {}}


def scm_state():
    e1 = {"n": "Siti", "div": "PROCESSING", "rate": "", "rek": "", "bank": "", "pemilik": "", "bp": True, "m": {"1": {"lem": 0, "pot": 0, "den": 0}},
          "a": {D1: "H", D2: "H"}, "q": {D1: 2}, "j": {}, "k": {D2: 1.5}, "t": {}, "rs": ""}
    e2 = {"n": "Tono", "div": "PHL", "rate": "", "rek": "9", "bank": "BNI", "pemilik": "TONO", "bp": False, "a": {D1: "H"}, "q": {}, "j": {}, "k": {}, "t": {}, "rs": ""}
    e3 = {"n": "Leni", "div": "PROCESSING", "a": {D1: "H"}, "q": {}, "j": {}, "k": {}, "t": {}}
    return {"ver": 7, "cur": "p1", "tab": "home", "logo": {}, "seed": {"buat": "X"}, "audit": [{"t": 1, "a": "x"}], "arsip": {}, "sites": ["BYD"],
            "ps": {"p1": {"name": "BYD", "key": "BYD", "start": D2, "end": D1, "rate": 125000, "mf": 5.5, "emps": [e1, e2]},
                   "p2": {"name": "Leno", "key": "Leno", "start": D2, "end": D1, "rate": 130000, "mf": 5.5, "emps": [e3]}}}


def _legacy(api, o):
    """Buat data lama: dokumen GW JSON utuh + brankas SCM terenkripsi (seperti V57)."""
    h = api.h(o)
    with api.main.db() as c:
        c.execute("UPDATE app_meta SET value='0' WHERE key='projects_rows'")
    for doc, data in ((f"sub_master--all", GW_MASTER), (f"sub_absen_d--{D1}", GW_DAY), (f"sub_absen--{MON}", GW_MONTH),
                      ("config--proyekgw", {"list": [{"id": "pg1", "gw": "SUB", "site": "", "bulan": MON, "nama": "SUB Nov"}]})):
        ok(api.c.put(f"/api/v1/shelter/module-store/absensi/{doc}", headers=h, json={"data": data}))
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    key = os.urandom(32)
    with api.main.db() as c:
        c.execute("INSERT INTO app_meta(key,value,updated_at) VALUES('module_vault_key:jnt',?, 'x') ON CONFLICT(key) DO UPDATE SET value=excluded.value", (base64.b64encode(key).decode(),))
    # satu gambar absensi lama terenkripsi di server
    iv1, iv2 = os.urandom(12), os.urandom(12)
    enc = lambda iv, b: base64.b64encode(AESGCM(key).encrypt(iv, b, None)).decode()
    ok(api.c.put("/api/v1/shelter/module-files/jnt/img1", headers=h, json={"pid": "p1", "iv": base64.b64encode(iv1).decode(), "d": enc(iv1, b"JPEG"),
                                                                          "mi": base64.b64encode(iv2).decode(), "m": enc(iv2, b'{"name":"a.jpg"}')}))
    iv = os.urandom(12)
    ct = base64.b64encode(AESGCM(key).encrypt(iv, json.dumps(scm_state()).encode(), None)).decode()
    ok(api.c.put("/api/v1/shelter/module-store/jnt/vault-c0", headers=h, json={"data": {"i": 0, "x": ct[:100]}}))
    ok(api.c.put("/api/v1/shelter/module-store/jnt/vault-c1", headers=h, json={"data": {"i": 1, "x": ct[100:]}}))
    ok(api.c.put("/api/v1/shelter/module-store/jnt/vault-meta", headers=h, json={"data": {"iv": base64.b64encode(iv).decode(), "rev": 5, "n": 2}}))


def test_migration_preview_apply_roundtrip_and_identity(api):
    o = api.owner(); h = api.h(o)
    api.approvals_off(o)
    andi = api.employee(o, employee_name="Andi Saputra", nik="3578000000000001", site_name="GW SUB", bank_name="BCA",
                        bank_account_number="1234567890", bank_account_holder="Andi Saputra", employment_type="Reguler")
    api.employee(o, employee_name="Siti", site_name="BYD", bank_name="Mandiri", bank_account_number="7770001112", bank_account_holder="SITI")
    _legacy(api, o)
    pre = ok(api.c.get("/api/v1/projects/scm/state", headers=h))
    assert pre["migrated"] is False and pre["readonly"] and set(pre["state"]["ps"]) == {"p1", "p2"}  # data lama tetap bisa dibaca
    assert api.c.put("/api/v1/projects/scm/state", headers=h, json={"state": pre["state"]}).status_code == 423
    pv = ok(api.c.post("/api/v1/admin/project-migration/preview", headers=h))
    assert pv["differences"] == [] and pv["applied"] is False and pv["gw"]["members"] == 2 and pv["gw"]["entries"] == 2
    assert {p["name"]: p["employees"] for p in pv["scm"]["projects"]} == {"BYD": 2, "Leno": 1}
    assert ok(api.c.get("/api/v1/admin/project-migration", headers=h))["enabled"] is False  # pratinjau tidak mengubah apa pun
    ap = ok(api.c.post("/api/v1/admin/project-migration/apply", headers=h))
    assert ap["applied"] is True and ap["images"] == {"converted": 1, "failed": 0}
    img = ok(api.c.get("/api/v1/shelter/module-files/jnt/img1", headers=h))
    assert img["iv"] == "" and base64.b64decode(img["d"]) == b"JPEG" and json.loads(base64.b64decode(img["m"])) == {"name": "a.jpg"}
    with api.main.db() as c:
        assert c.execute("SELECT COUNT(*) FROM proj_days WHERE module='absensi'").fetchone()[0] == 2
        assert c.execute("SELECT COUNT(*) FROM proj_members WHERE module='jnt'").fetchone()[0] == 3
        assert c.execute("SELECT payload_json FROM module_store WHERE doc_id='sub_master--all'").fetchone()[0] == '{"__rows":1}'
    # GW: dokumen dibaca ulang sama, identitas diisi dari Master Data
    day = ok(api.c.get(f"/api/v1/shelter/module-store/absensi/sub_absen_d--{D1}", headers=h))["data"]
    assert day == GW_DAY
    mst = ok(api.c.get("/api/v1/shelter/module-store/absensi/sub_master--all", headers=h))["data"]
    assert mst["n"] == 1 and mst["list"][0]["nama"] == "Andi Saputra" and mst["list"][0]["bank"] == "BCA" and mst["list"][1]["bank"] == "BRI"
    # SCM: state utuh, identitas dari Master Data
    st = ok(api.c.get("/api/v1/projects/scm/state", headers=h))
    assert st["migrated"] and st["rev"] == 1
    p1 = st["state"]["ps"]["p1"]
    siti = p1["emps"][0]
    assert siti["a"] == {D1: "H", D2: "H"} and siti["q"] == {D1: 2} and siti["k"] == {D2: 1.5} and siti["j"] == {}
    assert siti["bank"] == "Mandiri" and siti["rek"] == "7770001112" and p1["rate"] == 125000 and st["state"]["seed"] == {"buat": "X"}
    # daftar karyawan Master Data menghitung hari hadir dari absensi proyek
    emp = [x for x in ok(api.c.get("/api/v1/shelter/employees", headers=h, params={"attendance_month": MON}))["items"] if x["id"] == andi][0]
    assert emp["attendance_in_count"] == (1 if D1[:7] == MON else 0)
    # tulis ulang: perubahan per baris, revisi naik, konflik terdeteksi
    s2 = st["state"]; s2["ps"]["p1"]["emps"][1]["a"][D2] = "H"
    r = ok(api.c.put("/api/v1/projects/scm/state", headers=h, json={"state": s2, "base_rev": 1}))
    assert r["rev"] == 2
    assert api.c.put("/api/v1/projects/scm/state", headers=h, json={"state": s2, "base_rev": 1}).status_code == 409
    assert ok(api.c.get("/api/v1/projects/scm/state", headers=h))["state"]["ps"]["p1"]["emps"][1]["a"] == {D1: "H", D2: "H"}
    # dokumen vault lama tidak bisa ditulis lagi
    assert api.c.put("/api/v1/shelter/module-store/jnt/vault-meta", headers=h, json={"data": {}}).status_code == 409
    # tren kehadiran dari absensi proyek
    t = ok(api.c.get("/api/v1/overview/attendance-trend", headers=h))
    row = [x for x in t["series"] if x["key"] == D1][0]
    assert row["Reguler"] == 3 and row["PHL"] == 2  # GW Andi + SCM Siti, Leni ; PHL: GW Budi + SCM Tono
    assert {s["site"] for s in t["sites"]} == {"GW SUB", "BYD", "Leno"}


def test_scm_site_scope_server_side(api):
    o = api.owner(); h = api.h(o)
    ok(api.c.put("/api/v1/projects/scm/state", headers=h, json={"state": scm_state()}))
    _, t = api.user(o, "byd", "relation_officer", site_scope=["BYD"])
    st = ok(api.c.get("/api/v1/projects/scm/state", headers=api.h(t)))
    assert set(st["state"]["ps"]) == {"p1"}
    # akun BYD menyimpan tanpa Leno → Leno tidak terhapus; proyek baru di luar site ditolak diam-diam
    s = st["state"]; s["ps"]["p9"] = {"name": "Wankai", "start": D2, "end": D1, "emps": []}
    ok(api.c.put("/api/v1/projects/scm/state", headers=api.h(t), json={"state": s}))
    full = ok(api.c.get("/api/v1/projects/scm/state", headers=h))["state"]["ps"]
    assert set(full) == {"p1", "p2"}
    tr = ok(api.c.get("/api/v1/overview/attendance-trend", headers=api.h(t)))
    assert {x["site"] for x in tr["sites"]} == {"BYD"}


def test_resign_blacklist_not_carried_to_next_period(api):
    """B6: status Resign/Blacklist di Master Data → GW otomatis 'off', SCM menerima tanda & daftar nama yang dikeluarkan."""
    o = api.owner(); h = api.h(o)
    api.approvals_off(o)
    andi = api.employee(o, employee_name="Andi Saputra", nik="3578000000000001", site_name="GW SUB")
    siti = api.employee(o, employee_name="Siti", site_name="BYD")
    ok(api.c.put("/api/v1/shelter/module-store/absensi/sub_master--all", headers=h, json={"data": GW_MASTER}))
    ok(api.c.put("/api/v1/projects/scm/state", headers=h, json={"state": scm_state()}))
    ok(api.c.patch(f"/api/v1/shelter/employees/{andi}", headers=h, json={"employment_status": "resign", "status_note": "pindah kerja"}))
    ok(api.c.patch(f"/api/v1/shelter/employees/{siti}", headers=h, json={"employment_status": "blacklist", "status_note": "kasus"}))
    mst = ok(api.c.get("/api/v1/shelter/module-store/absensi/sub_master--all", headers=h))["data"]["list"]
    assert mst[0]["off"] is True and mst[0]["offBy"] == "resign" and not mst[1].get("off")
    # simpan ulang dari modul: tanda turunan tidak ikut tersimpan; aktif lagi → kembali ikut
    ok(api.c.put("/api/v1/shelter/module-store/absensi/sub_master--all", headers=h, json={"data": {"n": 1, "list": mst}}))
    ok(api.c.patch(f"/api/v1/shelter/employees/{andi}", headers=h, json={"employment_status": "aktif"}))
    assert not ok(api.c.get("/api/v1/shelter/module-store/absensi/sub_master--all", headers=h))["data"]["list"][0].get("off")
    st = ok(api.c.get("/api/v1/projects/scm/state", headers=h))["state"]
    assert st["ps"]["p1"]["emps"][0]["ms"] == "blacklist"
    r = ok(api.c.post("/api/v1/shelter/module-names-status", headers=h, json={"site": "BYD", "names": ["SITI", "Tono"]}))["items"]
    assert set(r) == {"SITI"} and r["SITI"]["status"] == "blacklist"


def test_global_search_respects_access_and_site(api):
    o = api.owner(); h = api.h(o)
    api.employee(o, employee_name="Rahmat Hidayat", site_name="BYD")
    api.employee(o, employee_name="Rahmat Lain", site_name="Leno")
    ok(api.c.put("/api/v1/projects/scm/state", headers=h, json={"state": scm_state()}))
    r = ok(api.c.get("/api/v1/search", headers=h, params={"q": "rahmat"}))["items"]
    assert {x["title"] for x in r if x["type"] == "karyawan"} == {"Rahmat Hidayat", "Rahmat Lain"}
    assert any(x["type"] == "proyek" and x["title"] == "Leno" for x in ok(api.c.get("/api/v1/search", headers=h, params={"q": "len"}))["items"])
    _, t = api.user(o, "byd", "personalia", site_scope=["BYD"])
    r2 = ok(api.c.get("/api/v1/search", headers=api.h(t), params={"q": "rahmat"}))["items"]
    assert [x["title"] for x in r2] == ["Rahmat Hidayat"]
    assert not [x for x in ok(api.c.get("/api/v1/search", headers=api.h(t), params={"q": "len"}))["items"] if x["type"] == "proyek"]


def test_master_data_masuk_count_from_projects(api):
    """Kolom Masuk di Master Data = hari hadir dari absensi proyek GW & SCM pada bulan yang dipilih."""
    o = api.owner(); h = api.h(o)
    ok(api.c.put("/api/v1/projects/scm/state", headers=h, json={"state": scm_state()}))       # modul disimpan dulu …
    siti = api.employee(o, employee_name="Siti", site_name="BYD")                               # … karyawan masuk Master Data sesudahnya
    andi = api.employee(o, employee_name="Andi Saputra", nik="3578000000000001", site_name="GW SUB")
    ok(api.c.put("/api/v1/shelter/module-store/absensi/sub_master--all", headers=h, json={"data": GW_MASTER}))
    ok(api.c.put(f"/api/v1/shelter/module-store/absensi/sub_absen_d--{D1}", headers=h, json={"data": GW_DAY}))
    ok(api.c.put(f"/api/v1/shelter/module-store/absensi/sub_absen_d--{D2}", headers=h, json={"data": GW_DAY}))
    # D2 untuk Andi dikoreksi jadi tidak hadir di rekap GW → tidak dihitung
    ok(api.c.put(f"/api/v1/shelter/module-store/absensi/sub_absen--{D2[:7]}", headers=h, json={"data": {"days": {}, "sh": 1, "ov": {f"3578000000000001|{D2[8:]}": "izin"}}}))
    def masuk(eid, month):
        items = ok(api.c.get("/api/v1/shelter/employees", headers=h, params={"attendance_month": month}))["items"]
        return [x for x in items if x["id"] == eid][0]["attendance_in_count"]
    exp_siti = {m: sum(1 for d in (D1, D2) if d[:7] == m) for m in {D1[:7], D2[:7]}}
    for m, n in exp_siti.items():
        assert masuk(siti, m) == n
        assert masuk(andi, m) == (1 if D1[:7] == m else 0)
    assert masuk(siti, "2020-01") == 0


def test_master_data_masuk_auto_month_and_unlinked_names(api):
    """Bawaan kolom Masuk = bulan terakhir yang punya absensi; nama absensi yang belum cocok dengan Master Data dilaporkan."""
    o = api.owner(); h = api.h(o)
    ok(api.c.put("/api/v1/projects/scm/state", headers=h, json={"state": scm_state()}))
    siti = api.employee(o, employee_name="Siti", site_name="BYD")
    r = ok(api.c.get("/api/v1/shelter/employees", headers=h, params={"attendance_month": "auto"}))
    latest = max(D1, D2)[:7]
    assert r["attendance"]["month"] == latest and r["attendance"]["latest_month"] == latest and r["attendance"]["rows_enabled"]
    assert [x for x in r["items"] if x["id"] == siti][0]["attendance_in_count"] == sum(1 for d in (D1, D2) if d[:7] == latest)
    # Tono hadir di proyek tetapi tidak ada di Master Data → muncul sebagai belum terhubung
    names = {x["name"] for x in r["attendance"]["unlinked"]}
    assert "Tono" in names and "Siti" not in names
    # setelah Tono ditambahkan ke Master Data, otomatis terhubung dan terhitung
    tono = api.employee(o, employee_name="Tono", site_name="Leno")
    r = ok(api.c.get("/api/v1/shelter/employees", headers=h, params={"attendance_month": D1[:7]}))
    assert "Tono" not in {x["name"] for x in r["attendance"]["unlinked"]}
    assert [x for x in r["items"] if x["id"] == tono][0]["attendance_in_count"] == 1
    # akun yang dibatasi site tidak melihat nama dari site lain
    _, t = api.user(o, "byd2", "personalia", site_scope=["BYD"])
    r2 = ok(api.c.get("/api/v1/shelter/employees", headers=api.h(t), params={"attendance_month": "auto"}))
    assert r2["attendance"]["unlinked"] == []
