"""V62 — Absen WA: extension WhatsApp → foto absen → usulan karyawan/tanggal → tautan ke absensi proyek."""
from __future__ import annotations

import glob
import hashlib
import io
import json
import time
from datetime import datetime, timezone

import pytest

from app.domains.absen_wa import matching as wa

P = wa.Person
PEOPLE = [P("1", "ABDUL ROCHIM", "3578082408800004", "REGULER"), P("2", "ABDUL ANSAR", "3526000000000004", "REGULER"),
          P("3", "CANDRA TRI", "3524072811000003", "REGULER"), P("4", "CANDRA", "3500000000000001", "PHL"),
          P("5", "CANDRA", "3500000000000002", "PHL"), P("6", "DAVVA RAIHAN AGUSTIN", "3578051206040005", "REGULER")]
from app.core import ocr as core_ocr  # noqa: E402

HAS_OCR = core_ocr.installed()


def ok(r, code=200):
    assert r.status_code == code, r.text
    return r.json()


# ------------------------------------------------------------------------------------------------ logika murni
@pytest.mark.parametrize("caption,want", [("Absen Abdul Rochim shift malam", "ABDUL ROCHIM"), ("abdul.rochim 🙏", "ABDUL ROCHIM"),
                                          ("  ", ""), ("Mas Davva hadir", "DAVVA")])
def test_caption_name(caption, want):
    assert wa.caption_name(caption) == want


@pytest.mark.parametrize("caption,status,emp", [
    ("ABDUL ROCHIM", "cocok", "1"), ("ABD ROCHIM", "mirip", "1"), ("ABDUL ROHIM", "mirip", "1"), ("ABDUL", "mirip", ""),
    ("CANDRA", "kembar", ""), ("BUDI SANTOSO", "tidak_ketemu", ""), ("", "kosong", ""), ("DAVVA RAIHAN", "mirip", "6")])
def test_match(caption, status, emp):
    r = wa.match(caption, PEOPLE)
    assert (r.status, r.karyawan_id) == (status, emp)


def test_resolve_nik_and_alias_first():
    assert wa.resolve_person("absen 3526000000000004", PEOPLE).karyawan_id == "2"
    assert wa.resolve_person("ROCH", PEOPLE, {"ROCH": "ABDUL ROCHIM"}).method == "alias"
    assert wa.find_nik("35780824088000041") == ""


@pytest.mark.parametrize("text,d,c,amb", [
    ("23/11/2026 20:01\nJl. Raya", "2026-11-23", "20:01", False), ("Minggu, 23 Nov 2026 19.58 WIB", "2026-11-23", "19:58", False),
    ("Nov 23, 2026 7:05 PM", "2026-11-23", "19:05", False), ("2026-11-23 21:10:33", "2026-11-23", "21:10", False),
    ("05/11/2026", "2026-11-05", "", True), ("11/23/2026", "2026-11-23", "", False), ("23-11-26", "2026-11-23", "", False),
    ("31/02/2026", "", "", False), ("tanpa tanggal 20:00", "", "", False), ("23/11/2026\nJl. Mawar No 12.30", "2026-11-23", "", False)])
def test_extract_dates(text, d, c, amb):
    hits = wa.extract_dates(text)
    if not d:
        assert hits == []
    else:
        assert (hits[0].date, hits[0].time, hits[0].ambiguous) == (d, c, amb)


def test_pick_date_prefers_period():
    h, inside = wa.pick_date(wa.extract_dates("11/05/2026"), "2026-11-01", "2026-11-30")
    assert inside and h.date == "2026-11-05"
    h, inside = wa.pick_date(wa.extract_dates("23/10/2026"), "2026-11-01", "2026-11-30")
    assert not inside and h.date == "2026-10-23"


def test_parse_stamp_tolerates_misreads():
    now = datetime(2026, 12, 9)
    assert wa.parse_stamp("26 NoWz026 07.58.25", now) == datetime(2026, 11, 26, 7, 58, 25)
    assert wa.parse_stamp("26 Jum 2026 07.58", now) is None  # bulan ambigu


def stamp_photo(text: str = "26 Nov 2026 07.58.25", size=(900, 1200)) -> bytes:
    from PIL import Image, ImageDraw, ImageFont

    img = Image.new("RGB", size, (70, 90, 60))
    d = ImageDraw.Draw(img)
    for i in range(0, size[0], 37):
        d.line([(i, 0), (size[0] - i, size[1])], fill=(120, 140, 100), width=3)
    fonts = [f for f in glob.glob("/usr/share/fonts/**/*.ttf", recursive=True) if "Sans-Bold" in f or "Sans.ttf" in f]
    font = ImageFont.truetype(fonts[0], 34) if fonts else ImageFont.load_default()
    d.text((int(size[0] * 0.52), int(size[1] * 0.94)), text, fill=(255, 255, 255), font=font)
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=85)
    return buf.getvalue()


@pytest.mark.skipif(not HAS_OCR, reason="PaddleOCR tidak terpasang")
def test_read_stamp_with_paddleocr():
    got = wa.read_stamp(stamp_photo(), lambda png, psm: core_ocr.read_text(png), trust_single=True)
    assert got == datetime(2026, 11, 26, 7, 58, 25)


# ------------------------------------------------------------------------------------------------ API
def meta(key, kind="photo", text="", day="2026-11-26", hhmm="08:01", **extra):
    ms = int(datetime.strptime(f"{day} {hhmm}", "%Y-%m-%d %H:%M").replace(tzinfo=timezone.utc).timestamp() * 1000) - 7 * 3600 * 1000
    return {"messageKey": key, "messageId": key[-10:], "idFormat": "new", "kind": kind, "groupName": "ABSEN GW SUB", "senderName": "Andi",
            "text": text, "sentAt": ms, "dateSource": "exact", "isoDate": day, "timeText": hhmm, "capturedAt": ms, "warnings": [], **extra}


def ingest(api, key, m, photo=None):
    files = {"photo": ("x.jpg", photo, "image/jpeg")} if photo else None
    return api.c.post("/api/v1/absen-wa/ingest", headers={"X-Extension-Key": key}, data={"metadata": json.dumps(m)}, files=files)


def wait(api, h, jid):
    for _ in range(400):
        st = api.c.get(f"/api/v1/jobs/{jid}", headers=h).json()
        if st["status"] in ("done", "failed"):
            return st
        time.sleep(0.05)
    raise AssertionError("job tidak selesai")


def test_keys_owner_only_and_ingest_auth(api):
    o = api.owner(); h = api.h(o)
    _, ro = api.user(o, "andi", "relation_officer")
    assert api.c.post("/api/v1/absen-wa/keys", headers=api.h(ro), json={"name": "x"}).status_code == 403
    k = ok(api.c.post("/api/v1/absen-wa/keys", headers=h, json={"name": "HP admin SUB", "site": "GW SUB"}))
    assert k["key"].startswith("shwa_") and k["site"] == "GW SUB"
    assert api.c.get("/api/v1/absen-wa/ping").status_code == 401
    assert ok(api.c.get("/api/v1/absen-wa/ping", headers={"X-Extension-Key": k["key"]}))["name"] == "HP admin SUB"
    assert ingest(api, "shwa_salah", meta("K1", "text", "halo")).status_code == 401
    assert ingest(api, k["key"], meta("K1", "text", "halo")).status_code == 201
    r = ingest(api, k["key"], meta("K1", "text", "halo"))
    assert r.status_code == 200 and r.json()["status"] == "duplicate"
    # foto: wajib file atau alasan gagal; SHA-256 diperiksa; jenis lain tidak boleh berfoto
    assert ingest(api, k["key"], meta("K2")).status_code == 400
    raw = stamp_photo()
    assert ingest(api, k["key"], meta("K3", photo={"sha256": "0" * 64}), raw).status_code == 400
    assert ingest(api, k["key"], meta("K4", "text"), raw).status_code == 400
    assert ingest(api, k["key"], meta("K5", photo={"sha256": hashlib.sha256(raw).hexdigest()}), raw).status_code == 201
    assert ingest(api, k["key"], meta("K6", "photo"), b"bukan gambar").status_code == 400
    # kunci dicabut → ditolak
    keys = ok(api.c.get("/api/v1/absen-wa/keys", headers=h))["items"]
    assert keys[0]["messages"] == 2 and keys[0]["last_group"] == "ABSEN GW SUB"
    ok(api.c.delete(f"/api/v1/absen-wa/keys/{k['id']}", headers=h))
    assert ingest(api, k["key"], meta("K7", "text", "x")).status_code == 401
    log = api.audit(o)
    assert any(a["action"] == "absen_wa_key_created" for a in log) and not any(k["key"] in json.dumps(a) for a in log)


def _scm_project(api, h, emps):
    st = {"ver": 7, "ps": {"p1": {"name": "GW SUB", "key": "GW SUB", "start": "2026-11-01", "end": "2026-11-30", "emps": emps}}}
    ok(api.c.put("/api/v1/projects/scm/state", headers=h, json={"state": st}))


def test_preview_links_aliases_and_site_scope(api):
    o = api.owner(); h = api.h(o)
    k_sub = ok(api.c.post("/api/v1/absen-wa/keys", headers=h, json={"name": "SUB", "site": "GW SUB"}))["key"]
    k_byd = ok(api.c.post("/api/v1/absen-wa/keys", headers=h, json={"name": "BYD", "site": "BYD"}))["key"]
    _scm_project(api, h, [{"n": "ABDUL ROCHIM", "div": "PROCESSING", "a": {}}, {"n": "CANDRA TRI", "div": "PHL", "a": {}}])
    raw = stamp_photo()
    ids = {}
    for key, cap, day in (("A", "Absen Abdul Rochim", "2026-11-26"), ("B", "candra", "2026-11-27"), ("C", "abdul rochim", "2026-10-02")):
        ids[key] = ingest(api, k_sub, meta("M" + key, text=cap, day=day), raw).json()["id"]
    ids["X"] = ingest(api, k_byd, meta("MX", text="Abdul Rochim", day="2026-11-26"), raw).json()["id"]
    roster = [{"id": "i:0", "nama": "ABDUL ROCHIM"}, {"id": "i:1", "nama": "CANDRA TRI"}]
    body = {"module": "scm", "scope": "p1", "start": "2026-11-01", "end": "2026-11-30", "roster": roster}
    pv = ok(api.c.post("/api/v1/absen-wa/preview", headers=h, json=body))
    by = {i["id"]: i for i in pv["items"]}
    assert ids["X"] not in by and ids["C"] not in by          # site lain & dikirim di luar periode
    a = by[ids["A"]]
    assert (a["status"], a["karyawan_id"], a["tanggal"], a["sumber_tanggal"], a["jam"]) == ("cocok", "i:0", "2026-11-26", "kirim", "08:01")
    assert by[ids["B"]]["status"] == "mirip" and by[ids["B"]]["karyawan_id"] == ""
    # foto bisa dibuka; akun ber-site BYD tidak melihat foto GW SUB
    assert api.c.get(a["photo_url"], headers=h).status_code == 200
    _, t = api.user(o, "staf", "relation_officer", site_scope=["BYD"])
    assert api.c.get(a["photo_url"], headers=api.h(t)).status_code == 404
    lst = ok(api.c.get("/api/v1/absen-wa/messages", headers=api.h(t), params={"kind": "photo"}))
    assert [m["id"] for m in lst["items"]] == [ids["X"]]
    # modul menulis absensi lalu mencatat tautan; ejaan "CANDRA" dipelajari sebagai alias CANDRA TRI
    res = ok(api.c.post("/api/v1/absen-wa/links", headers=h, json={"module": "scm", "scope": "p1", "items": [
        {"id": ids["A"], "karyawan_id": "i:0", "karyawan_nama": "ABDUL ROCHIM", "tanggal": "2026-11-26", "jam": "08:01"},
        {"id": ids["B"], "karyawan_id": "i:1", "karyawan_nama": "CANDRA TRI", "tanggal": "2026-11-27", "jam": "07:00"}]}))
    assert res["linked"] == 2 and res["aliases"] == 1
    pv = ok(api.c.post("/api/v1/absen-wa/preview", headers=h, json=body))
    assert pv["items"] == []  # yang sudah dimasukkan disembunyikan
    pv = ok(api.c.post("/api/v1/absen-wa/preview", headers=h, json={**body, "include_done": True}))
    assert {i["status"] for i in pv["items"]} == {"sudah"}
    # foto baru dengan caption "candra" sekarang langsung cocok lewat alias
    nid = ingest(api, k_sub, meta("MB2", text="Candra", day="2026-11-28"), raw).json()["id"]
    nb = {i["id"]: i for i in ok(api.c.post("/api/v1/absen-wa/preview", headers=h, json=body))["items"]}[nid]
    assert (nb["status"], nb["method"], nb["karyawan_id"]) == ("cocok", "alias", "i:1")
    # tautan tidak bisa dipindah ke proyek lain; bisa dilepas
    _scm2 = {"ver": 7, "ps": {"p1": {"name": "GW SUB", "key": "GW SUB", "start": "2026-11-01", "end": "2026-11-30", "emps": []},
                              "p2": {"name": "GW SUB", "key": "GW SUB", "start": "2026-11-01", "end": "2026-11-30", "emps": []}}}
    ok(api.c.put("/api/v1/projects/scm/state", headers=h, json={"state": _scm2, "base_rev": 1}))
    r = ok(api.c.post("/api/v1/absen-wa/links", headers=h, json={"module": "scm", "scope": "p2", "items": [
        {"id": ids["A"], "karyawan_id": "i:0", "karyawan_nama": "X", "tanggal": "2026-11-26"}]}))
    assert r["linked"] == 0 and "proyek lain" in r["skipped"][0]["why"]
    ok(api.c.delete(f"/api/v1/absen-wa/links/{ids['A']}", headers=h))
    ok(api.c.post("/api/v1/absen-wa/messages/review", headers=h, json={"ids": [ids["A"]], "review": "abaikan"}))
    assert ids["A"] not in {i["id"] for i in ok(api.c.post("/api/v1/absen-wa/preview", headers=h, json=body))["items"]}
    # akses: tanpa menu SCM → ditolak
    _, p = api.user(o, "personal", "personalia")
    assert api.c.post("/api/v1/absen-wa/preview", headers=api.h(p), json=body).status_code == 403


@pytest.mark.skipif(not HAS_OCR, reason="PaddleOCR tidak terpasang")
def test_ocr_job_uses_photo_stamp_date(api):
    o = api.owner(); h = api.h(o)
    key = ok(api.c.post("/api/v1/absen-wa/keys", headers=h, json={"name": "SUB"}))["key"]
    _scm_project(api, h, [{"n": "ABDUL ROCHIM", "div": "PROCESSING", "a": {}}])
    mid = ingest(api, key, meta("S1", text="abdul rochim", day="2026-11-27", hhmm="09:30"), stamp_photo()).json()["id"]
    assert ok(api.c.get("/api/v1/absen-wa/status", headers=h))["ocr_pending"] == 1
    r = ok(api.c.post("/api/v1/absen-wa/ocr", headers=h, json={}))
    st = wait(api, h, r["job_id"])
    assert st["status"] == "done", st
    it = ok(api.c.post("/api/v1/absen-wa/preview", headers=h, json={"module": "scm", "scope": "p1", "start": "2026-11-01", "end": "2026-11-30",
                                                                    "roster": [{"id": "i:0", "nama": "ABDUL ROCHIM"}]}))["items"][0]
    assert it["id"] == mid and (it["tanggal"], it["sumber_tanggal"], it["jam"]) == ("2026-11-26", "foto", "07:58")
    assert "berbeda dengan tanggal kirim" in " ".join(it["notes"])


def test_extension_zip_and_status(api):
    o = api.owner(); h = api.h(o)
    st = ok(api.c.get("/api/v1/absen-wa/status", headers=h))
    assert st["is_owner"] and "ocr" in st and st["ocr"]["engine"] == "PaddleOCR"
    r = api.c.get("/api/v1/absen-wa/extension.zip", headers=h)
    assert r.status_code == (200 if st["extension_available"] else 404)


def test_retention_purge(api):
    from app.domains.absen_wa import store as absen_wa_store

    o = api.owner(); h = api.h(o)
    key = ok(api.c.post("/api/v1/absen-wa/keys", headers=h, json={"name": "SUB"}))["key"]
    mid = ingest(api, key, meta("R1", text="x"), stamp_photo()).json()["id"]
    with api.main.db() as conn:
        conn.execute("UPDATE wa_messages SET received_at='2020-01-01T00:00:00+00:00' WHERE id=?", (mid,))
        path = absen_wa_store.photo_path(api.main.DATA_DIR, conn.execute("SELECT * FROM wa_messages WHERE id=?", (mid,)).fetchone())
        assert path.is_file()
        assert absen_wa_store.purge_older_than(conn, api.main.DATA_DIR, 120) == 1
    assert not path.is_file()


def test_server_url_dan_kode_sambung_untuk_extension(api, monkeypatch):
    """2.0.1: dashboard menampilkan alamat server + kunci + kode sambung (alamat & kunci sekaligus) untuk disalin."""
    import base64

    o = api.owner(); h = api.h(o)
    st = ok(api.c.get("/api/v1/absen-wa/status", headers=h))
    assert st["server_url"].startswith("http")
    k = ok(api.c.post("/api/v1/absen-wa/keys", headers=h, json={"name": "HP admin"}))
    assert k["server"] == st["server_url"]
    code = k["connect_code"]
    assert code.startswith("MCWA1.")
    raw = code.split(".", 1)[1]
    data = json.loads(base64.urlsafe_b64decode(raw + "=" * (-len(raw) % 4)))
    assert data == {"u": k["server"], "k": k["key"]}
    # PUBLIC_BASE_URL (produksi, mis. Oracle Cloud) didahulukan
    from app.domains.auth import service as auth_service
    monkeypatch.setattr(auth_service, "PUBLIC_BASE_URL", "https://absen.contoh.id")
    assert ok(api.c.get("/api/v1/absen-wa/status", headers=h))["server_url"] == "https://absen.contoh.id"
    k2 = ok(api.c.post("/api/v1/absen-wa/keys", headers=h, json={"name": "HP 2"}))
    assert k2["server"] == "https://absen.contoh.id"
    assert ok(api.c.get("/api/v1/absen-wa/ping", headers={"X-Extension-Key": k2["key"]}))["server"] == "Monitoring Center"
