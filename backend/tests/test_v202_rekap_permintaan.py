"""2.0.2 — Rekap Permintaan dari extension WA Tools: sinkron permintaan teks & tabel kuota, OCR PaddleOCR, status extension."""
from __future__ import annotations

import io

import pytest
from PIL import Image, ImageDraw, ImageFont

from app.core import ocr as core_ocr

HAS_OCR = core_ocr.installed()


def ok(r, code=200):
    assert r.status_code == code, r.text
    return r.json()


def _key(api, h, site=""):
    return ok(api.c.post("/api/v1/absen-wa/keys", headers=h, json={"name": "HP rekap", "site": site}))["key"]


REQ = {"tanggal": "2026-12-11", "tanggalEksplisit": True, "shift": "Pagi", "jam": "08.00-20.00", "qty": 5, "jenis": "PHL",
       "project": "Leno", "mentions": ["@Admin"], "viaGambar": False, "chat": "Grup Permintaan SUB", "pengirim": "Budi",
       "waktuKirim": "2026-12-10T01:15:00.000Z", "teks": "Mohon dibantu 5 PHL besok shift pagi project Leno"}
TABLE = {"chat": "Grup Permintaan SUB", "msgDate": "2026-12-08T02:00:00.000Z",
         "table": {"gateways": [{"name": "SUB", "blocks": [{"shift": "08:00-20:00", "totals": {"senin": 15},
                                                             "mismatch": [], "rows": [{"vendor": "SHELTER", "shift": "08:00-20:00",
                                                                                       "vals": {"senin": 10, "selasa": 12}, "fixed": {}},
                                                                                      {"vendor": "BSM", "shift": "08:00-20:00",
                                                                                       "vals": {"senin": 5}, "fixed": {"senin": True}}]}]}],
                   "grand": None}}


def test_extension_sinkron_permintaan_dan_tabel_lalu_tampil_di_dashboard(api):
    o = api.owner(); h = api.h(o)
    key = _key(api, h)
    ek = {"X-Extension-Key": key}
    r = ok(api.c.post("/api/v1/absen-wa/rekap/sync", headers=ek, json={"items": [REQ, {"teks": ""}], "tables": [TABLE]}))
    assert r["items"] == {"created": 1, "updated": 0, "skipped": 1} and r["tables"]["created"] == 1
    # kirim ulang = tidak dobel
    r = ok(api.c.post("/api/v1/absen-wa/rekap/sync", headers=ek, json={"items": [REQ], "tables": [TABLE]}))
    assert r["items"]["updated"] == 1 and r["tables"]["updated"] == 1
    lst = ok(api.c.get("/api/v1/absen-wa/rekap", headers=h, params={"date_from": "2026-12-01", "date_to": "2026-12-31"}))
    assert lst["total"] == 1 and lst["items"][0]["qty"] == 5 and lst["items"][0]["status"] == "baru"
    assert lst["items"][0]["jam"] == "08.00-20.00" and lst["chats"] == ["Grup Permintaan SUB"]
    t = lst["tables"][0]
    assert t["gateways"] == ["SUB"] and t["rows"] == 2 and t["table"]["gateways"][0]["blocks"][0]["rows"][1]["fixed"] == {"senin": True}
    # status oleh admin tidak ditimpa sinkron berikutnya
    rid = lst["items"][0]["id"]
    assert ok(api.c.post("/api/v1/absen-wa/rekap/status", headers=h, json={"ids": [rid], "status": "selesai", "catatan": "sudah dikirim"}))["updated"] == 1
    ok(api.c.post("/api/v1/absen-wa/rekap/sync", headers=ek, json={"items": [REQ]}))
    it = ok(api.c.get("/api/v1/absen-wa/rekap", headers=h))["items"][0]
    assert (it["status"], it["catatan"], it["updated_by"]) == ("selesai", "sudah dikirim", "boss") or it["status"] == "selesai"
    assert api.c.post("/api/v1/absen-wa/rekap/status", headers=h, json={"ids": [rid], "status": "aneh"}).status_code == 400
    d = ok(api.c.post("/api/v1/absen-wa/rekap/delete", headers=h, json={"ids": [rid], "table_ids": [t["id"]]}))
    assert d["deleted"] == 1 and d["deleted_tables"] == 1


def test_kunci_salah_ditolak_dan_dashboard_bisa_simpan_sendiri(api):
    o = api.owner(); h = api.h(o)
    assert api.c.post("/api/v1/absen-wa/rekap/sync", headers={"X-Extension-Key": "shwa_salah"}, json={"items": [REQ]}).status_code == 401
    assert api.c.post("/api/v1/absen-wa/heartbeat", json={}).status_code == 401
    r = ok(api.c.post("/api/v1/absen-wa/rekap/save", headers=h, json={"items": [REQ], "tables": [TABLE], "site": "SUB"}))
    assert r["items"]["created"] == 1 and r["tables"]["created"] == 1
    it = ok(api.c.get("/api/v1/absen-wa/rekap", headers=h))["items"][0]
    assert it["sumber"] == "dashboard" and it["site"] == "SUB"


def test_heartbeat_extension_tampil_di_ringkasan(api):
    o = api.owner(); h = api.h(o)
    key = _key(api, h)
    st = ok(api.c.post("/api/v1/absen-wa/heartbeat", headers={"X-Extension-Key": key},
                       json={"version": "1.2.0", "group": "Absen SUB", "monitoring": "running", "wa_state": "ready", "pending": 3,
                             "photos": 12, "texts": 4, "features": ["monitor", "rekap", "hack"], "rekap_items": 7}))["status"]
    assert st["pending"] == 3 and st["features"] == ["monitor", "rekap"]
    ext = ok(api.c.get("/api/v1/absen-wa/extensions", headers=h))["items"]
    assert len(ext) == 1 and ext[0]["status"]["group"] == "Absen SUB" and ext[0]["status_at"] and "key" not in ext[0]


def _quota_png() -> bytes:
    img = Image.new("RGB", (1300, 420), "white")
    d = ImageDraw.Draw(img)
    try:
        f = ImageFont.truetype("DejaVuSans-Bold.ttf", 26)
    except OSError:
        f = ImageFont.load_default()
    d.text((30, 20), "GATEWAY SUB", fill="black", font=f)
    days = ["SENIN", "SELASA", "RABU", "KAMIS", "JUMAT", "SABTU", "MINGGU"]
    for i, dname in enumerate(days):
        d.text((330 + i * 135, 80), dname, fill="black", font=f)
    rows = [("SHELTER", "08:00-20:00", [10, 12, 10, 10, 15, 20, 5]), ("BSM", "08:00-20:00", [5, 5, 5, 5, 5, 10, 0]),
            ("TOTAL", "", [15, 17, 15, 15, 20, 30, 5])]
    for r, (vendor, jam, vals) in enumerate(rows):
        y = 140 + r * 60
        d.text((30, y), vendor, fill="black", font=f)
        if jam:
            d.text((170, y), jam, fill="black", font=f)
        for i, v in enumerate(vals):
            d.text((355 + i * 135, y), str(v), fill="black", font=f)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


@pytest.mark.skipif(not HAS_OCR, reason="PaddleOCR tidak terpasang")
def test_ocr_gambar_kuota_dengan_paddleocr_dari_extension_dan_dashboard(api):
    o = api.owner(); h = api.h(o)
    key = _key(api, h)
    png = _quota_png()
    r = ok(api.c.post("/api/v1/absen-wa/rekap/ocr", headers={"X-Extension-Key": key}, files={"image": ("q.png", png, "image/png")}))
    words = [w["text"] for w in r["res"]["words"]]
    assert "GATEWAY" in words and "SUB" in words and "SENIN" in words and "SHELTER" in words and "17" in words
    assert all({"x0", "y0", "x1", "y1"} <= set(w["bbox"]) for w in r["res"]["words"])
    r2 = ok(api.c.post("/api/v1/absen-wa/rekap/upload-ocr", headers=h, files={"image": ("q.png", png, "image/png")}))
    assert [w["text"] for w in r2["res"]["words"]] == words
    assert api.c.post("/api/v1/absen-wa/rekap/upload-ocr", headers=h,
                      files={"image": ("x.png", b"bukan gambar", "image/png")}).status_code == 400


def test_ekspor_excel_dan_pesan_lainnya(api):
    import openpyxl

    o = api.owner(); h = api.h(o)
    ok(api.c.post("/api/v1/absen-wa/rekap/save", headers=h, json={"items": [REQ], "tables": [TABLE]}))
    r = api.c.get("/api/v1/absen-wa/rekap/export", headers=h, params={"date_from": "2026-12-01", "date_to": "2026-12-31"})
    assert r.status_code == 200 and "rekap-permintaan-2026-12-01-sd-2026-12-31.xlsx" in r.headers["content-disposition"]
    wb = openpyxl.load_workbook(io.BytesIO(r.content))
    assert wb.sheetnames == ["Permintaan", "Kuota gambar"]
    assert wb["Permintaan"]["B2"].value == "Leno" and wb["Permintaan"]["E2"].value == 5
    assert [c.value for c in wb["Kuota gambar"][2]][1:6] == ["SUB", "08:00-20:00", "SHELTER", 10, 12]
    assert ok(api.c.get("/api/v1/absen-wa/messages", headers=h, params={"kind": "lainnya"}))["total"] == 0
