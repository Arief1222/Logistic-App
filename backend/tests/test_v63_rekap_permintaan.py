"""V63 — Rekap Permintaan: extension mengirim jumlah permintaan (chat) & kuota gambar → tab Rekap Permintaan."""
from __future__ import annotations

import pytest

from app.domains.rekap_permintaan import store as rk

URL_IN = "/api/v1/absen-wa/rekap-permintaan"
URL = "/api/v1/rekap-permintaan"


def ok(r, code=200):
    assert r.status_code == code, r.text
    return r.json()


def item(cid, tanggal="2026-12-11", qty=5, project="Nabati", jam="06.00-15.00", shift="Pagi", **extra):
    return {"id": cid, "chat": "Grup Permintaan GW", "pengirim": "Budi", "waktuKirim": "2026-12-10T01:15:00.000Z",
            "tanggal": tanggal, "tanggalEksplisit": True, "shift": shift, "jam": jam, "qty": qty, "jenis": "PHL",
            "project": project, "viaGambar": False, "mentions": ["@Rina"], "teks": f"Mohon dibantu {qty} PHL project {project}", **extra}


def kuota(cid, msg_date="2026-12-10T02:00:00.000Z", rows=None):
    rows = rows if rows is not None else [
        {"gateway": "SBY", "shift": "08:00-20:00", "vendor": "SHELTER", "hari": "jumat", "tanggal": "2026-12-11", "jumlah": 10,
         "dikoreksi": False, "cocokTotal": True},
        {"gateway": "SBY", "shift": "08:00-20:00", "vendor": "BSM", "hari": "jumat", "tanggal": "2026-12-11", "jumlah": 5},
        {"gateway": "SBY", "shift": "20:00-08:00", "vendor": "SHELTER", "hari": "jumat", "tanggal": "2026-12-11", "jumlah": 12,
         "dikoreksi": True, "cocokTotal": False},
        {"gateway": "MKS", "shift": "08:00-20:00", "vendor": "SHELTER", "hari": "sabtu", "tanggal": "2026-12-12", "jumlah": 4},
    ]
    return {"id": cid, "chat": "Grup Permintaan GW", "msgDate": msg_date, "rows": rows}


def new_key(api, h, name="HP admin", site=""):
    return ok(api.c.post("/api/v1/absen-wa/keys", headers=h, json={"name": name, "site": site}))["key"]


def send(api, key, items=(), kq=()):
    return api.c.post(URL_IN, headers={"X-Extension-Key": key}, json={"items": list(items), "kuota": list(kq)})


# ------------------------------------------------------------------------------------------------ validasi murni
def test_parse_payload_validation():
    items, kq = rk.parse_payload({"items": [item("rA")], "kuota": [kuota("kA")]})
    assert items[0]["qty"] == 5 and items[0]["jenis"] == "PHL" and items[0]["sent_at"].startswith("2026-12-10T01:15")
    assert len(kq[0]["rows"]) == 4 and kq[0]["rows"][2]["cocok_total"] == 0 and kq[0]["rows"][1]["cocok_total"] == 1
    assert rk.parse_item(item("rB", qty=None))["qty"] is None
    for bad in (item("rC", tanggal="11/12/2026"), item("rD", tanggal="2026-02-31"), item("r E"), item("rF", qty=-1),
                item("rG", qty="banyak")):
        with pytest.raises(rk.RekapError):
            rk.parse_item(bad)
    with pytest.raises(rk.RekapError):
        rk.parse_kuota(kuota("kB", rows=[{"gateway": "", "vendor": "X", "tanggal": "2026-12-11", "jumlah": 1}]))
    with pytest.raises(rk.RekapError) as e:
        rk.parse_payload({"items": [item(f"r{i}") for i in range(rk.MAX_ITEMS + 1)]})
    assert e.value.status == 413
    with pytest.raises(rk.RekapError):
        rk.parse_payload([1, 2])


def test_is_intro_caption_gambar_tidak_dihitung():
    assert rk.is_intro({"via_gambar": True, "qty": None, "jam": ""})
    assert not rk.is_intro({"via_gambar": True, "qty": 3, "jam": ""})
    assert not rk.is_intro({"via_gambar": False, "qty": None, "jam": ""})


# ------------------------------------------------------------------------------------------------ API
def test_ingest_auth_upsert_and_summary(api):
    o = api.owner(); h = api.h(o)
    key = new_key(api, h)
    assert send(api, "shwa_salah", [item("r1")]).status_code == 401
    assert api.c.post(URL_IN, headers={"X-Extension-Key": key}, content=b"bukan json").status_code == 400
    assert send(api, key, [item("r1", tanggal="2026-13-01")]).status_code == 400

    res = ok(send(api, key, [item("r1"), item("r2", qty=3, jam="", shift="Malam"), item("r3", qty=2),
                             item("r4", qty=None, jam="", shift="", project="", viaGambar=True, teks="Permintaan kuota MP sesuai tabel"),
                             item("r5", tanggal="2026-12-20", qty=9)],
                       [kuota("k1")]))
    assert res["items_created"] == 5 and res["kuota_created"] == 1 and res["kuota_rows"] == 4
    # kirim ulang = perbarui (tidak dobel)
    res = ok(send(api, key, [item("r1", qty=6)], [kuota("k1")]))
    assert res["items_updated"] == 1 and res["kuota_updated"] == 1 and res["items_created"] == 0

    d = ok(api.c.get(URL, headers=h, params={"date_from": "2026-12-11", "date_to": "2026-12-12"}))
    assert {i["id"] for i in d["items"]} and len(d["items"]) == 4  # r5 di luar rentang
    assert d["totals"] == {"orang": 6 + 3 + 2, "pesan": 3, "tanpa_jumlah": 0, "kuota": 10 + 5 + 12 + 4, "kuota_baris_lama": 0}
    intro = [i for i in d["items"] if i["pengantar_gambar"]]
    assert len(intro) == 1 and intro[0]["teks"].startswith("Permintaan kuota")
    summ = {(s["project"], s["slot"]): s for s in d["summary"]}
    assert summ[("Nabati", "06.00 - 15.00")]["total"] == 8 and summ[("Nabati", "06.00 - 15.00")]["pesan"] == 2
    assert summ[("Nabati", "Malam")]["total"] == 3
    k = {(r["gateway"], r["shift"], r["vendor"]): r for r in d["kuota"]}
    assert k[("SBY", "20:00-08:00", "SHELTER")]["dikoreksi"] and not k[("SBY", "20:00-08:00", "SHELTER")]["cocok_total"]
    assert d["vendors"] == ["BSM", "SHELTER"] and d["chats"] == ["Grup Permintaan GW"] and d["projects"] == ["Nabati"]
    assert d["last_received"] and d["images"][0]["dipakai"] and d["images"][0]["key_name"] == "HP admin"
    # filter
    assert len(ok(api.c.get(URL, headers=h, params={"date_from": "2026-12-11", "q": "tabel"}))["items"]) == 1
    assert ok(api.c.get(URL, headers=h, params={"date_from": "2026-12-11", "project": "nabati"}))["totals"]["orang"] == 11
    assert api.c.get(URL, headers=h, params={"date_from": "2026-01-01", "date_to": "2026-12-31"}).status_code == 400
    assert api.c.get(URL, headers=h, params={"date_from": "kemarin"}).status_code == 400


def test_kuota_pakai_gambar_terbaru_per_gateway_tanggal(api):
    o = api.owner(); h = api.h(o)
    key = new_key(api, h)
    ok(send(api, key, [], [kuota("lama", "2026-12-07T02:00:00Z")]))
    baru = [{"gateway": "SBY", "shift": "08:00-20:00", "vendor": "SHELTER", "tanggal": "2026-12-11", "jumlah": 20}]
    ok(send(api, key, [], [kuota("baru", "2026-12-10T05:00:00Z", baru)]))
    d = ok(api.c.get(URL, headers=h, params={"date_from": "2026-12-11", "date_to": "2026-12-12"}))
    sby = [r for r in d["kuota"] if r["gateway"] == "SBY"]
    assert [(r["vendor"], r["jumlah"]) for r in sby] == [("SHELTER", 20)]  # gambar lama untuk SBY 11 Des diganti
    assert [r["jumlah"] for r in d["kuota"] if r["gateway"] == "MKS"] == [4]  # MKS hanya ada di gambar lama → tetap dipakai
    assert d["totals"]["kuota_baris_lama"] == 3
    assert {i["dipakai"] for i in d["images"]} == {True}


def test_hide_restore_permissions_and_site_scope(api):
    o = api.owner(); h = api.h(o)
    k_sub = new_key(api, h, "SUB", "GW SUB")
    k_byd = new_key(api, h, "BYD", "BYD")
    ok(send(api, k_sub, [item("s1", qty=7)], [kuota("ks")]))
    ok(send(api, k_byd, [item("b1", qty=4, project="Wings")]))
    d = ok(api.c.get(URL, headers=h, params={"date_from": "2026-12-11"}))
    assert d["totals"]["orang"] == 11
    sid = next(i["id"] for i in d["items"] if i["qty"] == 7)

    # akun ber-site BYD hanya melihat data kunci BYD (dan data tanpa site)
    _, t = api.user(o, "staf", "relation_officer", site_scope=["BYD"])
    d2 = ok(api.c.get(URL, headers=api.h(t), params={"date_from": "2026-12-11"}))
    assert [i["qty"] for i in d2["items"]] == [4] and d2["kuota"] == []
    assert api.c.post(f"{URL}/hide", headers=api.h(t), json={"kind": "items", "ids": [sid]}).status_code == 404

    # akun tanpa akses Gateway/SCM ditolak
    _, p = api.user(o, "pers", "personalia")
    assert api.c.get(URL, headers=api.h(p), params={"date_from": "2026-12-11"}).status_code == 403

    # abaikan → tidak dihitung; tampilkan lagi → dihitung
    ok(api.c.post(f"{URL}/hide", headers=h, json={"kind": "items", "ids": [sid]}))
    assert ok(api.c.get(URL, headers=h, params={"date_from": "2026-12-11"}))["totals"]["orang"] == 4
    all_ = ok(api.c.get(URL, headers=h, params={"date_from": "2026-12-11", "include_hidden": "true"}))
    assert any(i["hidden"] for i in all_["items"]) and all_["totals"]["orang"] == 4
    # kiriman ulang dari extension tidak membatalkan "abaikan"
    ok(send(api, k_sub, [item("s1", qty=8)]))
    assert ok(api.c.get(URL, headers=h, params={"date_from": "2026-12-11"}))["totals"]["orang"] == 4
    ok(api.c.post(f"{URL}/hide", headers=h, json={"kind": "items", "ids": [sid], "hidden": False}))
    assert ok(api.c.get(URL, headers=h, params={"date_from": "2026-12-11"}))["totals"]["orang"] == 12
    img = ok(api.c.get(URL, headers=h, params={"date_from": "2026-12-11"}))["images"][0]["id"]
    ok(api.c.post(f"{URL}/hide", headers=h, json={"kind": "kuota", "ids": [img]}))
    assert ok(api.c.get(URL, headers=h, params={"date_from": "2026-12-11"}))["kuota"] == []
    assert api.c.post(f"{URL}/hide", headers=h, json={"kind": "lain", "ids": [img]}).status_code == 400
    assert any(a["action"] == "rekap_permintaan_hide" for a in api.audit(o))


def test_revoked_key_rejected_and_purge(api):
    o = api.owner(); h = api.h(o)
    key = new_key(api, h)
    ok(send(api, key, [item("old", tanggal="2020-01-02")], [kuota("kold", rows=[
        {"gateway": "SBY", "vendor": "SHELTER", "tanggal": "2020-01-02", "jumlah": 3}])]))
    ok(send(api, key, [item("new")]))
    with api.main.db() as conn:
        assert rk.purge_older_than(conn, 120) == 2
        assert conn.execute("SELECT COUNT(*) FROM rekap_requests").fetchone()[0] == 1
        assert conn.execute("SELECT COUNT(*) FROM rekap_quota_images").fetchone()[0] == 0
    kid = ok(api.c.get("/api/v1/absen-wa/keys", headers=h))["items"][0]["id"]
    ok(api.c.delete(f"/api/v1/absen-wa/keys/{kid}", headers=h))
    assert send(api, key, [item("x")]).status_code == 401
