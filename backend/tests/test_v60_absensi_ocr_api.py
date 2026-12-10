"""V60 — API Absensi OCR: unggah → baca (job) → koreksi → konfirmasi, hak akses, dan audit.

Jalankan di server:  python -m pytest -q tests/test_v60_absensi_ocr_api.py   (butuh FastAPI + Tesseract untuk uji baca)."""
from __future__ import annotations

import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent))
import v60_ocr_fixture as fx  # noqa: E402
from conftest import api  # noqa: E402,F401
from test_v59_pkhl_zip import wait_job  # noqa: E402

from app.domains.absensi_ocr import engine as ocr  # noqa: E402

B = "/api/v1/absensi-ocr"
needs_ocr = pytest.mark.skipif(not ocr.ocr_available(), reason="PaddleOCR belum terpasang")
ROSTER = [{"id": "i:0", "nama": "BUDI SANTOSO"}, {"id": "i:1", "nama": "SITI AMINAH"}, {"id": "i:3", "nama": "AGUS WIJAYA"}]


def _upload(api, tok, raw, scope="p1", module="scm"):
    r = api.c.post(f"{B}/images", headers=api.h(tok), data={"module": module, "scope": scope, "site": "SITE A"},
                   files=[("images", ("form.png", raw, "image/png"))])
    assert r.status_code == 200, r.text
    return r.json()["items"][0]


def test_unggah_dedupe_daftar_dan_tolak_bukan_gambar(api):
    tok = api.owner()
    a = _upload(api, tok, fx.build_form())
    assert a["id"] and not a["duplicate"]
    assert _upload(api, tok, fx.build_form())["duplicate"] is True
    bad = api.c.post(f"{B}/images", headers=api.h(tok), data={"module": "scm", "scope": "p1"},
                     files=[("images", ("x.png", b"%PDF-1.4 palsu", "image/png"))]).json()["items"][0]
    assert "error" in bad
    items = api.c.get(f"{B}/images", headers=api.h(tok), params={"module": "scm", "scope": "p1"}).json()["items"]
    assert [i["status"] for i in items] == ["belum_dibaca"]
    assert api.c.get(f"{B}/images", headers=api.h(tok), params={"module": "gw", "scope": "p1"}).json()["items"] == []
    f = api.c.get(f"{B}/images/{a['id']}/file", headers=api.h(tok))
    assert f.status_code == 200 and f.headers["content-type"] == "image/png" and f.headers["cache-control"].startswith("private")


def test_tanpa_login_dan_tanpa_hak_akses_ditolak(api):
    tok = api.owner()
    a = _upload(api, tok, fx.build_form())
    assert api.c.get(f"{B}/images/{a['id']}").status_code == 401
    assert api.c.get(f"{B}/status").status_code == 401
    api.approvals_off(tok)
    _, rec = api.user(tok, "rekrut", "recruitment")  # peran tanpa menu SCM/Gateway
    assert api.c.get(f"{B}/images/{a['id']}", headers=api.h(rec)).status_code == 403
    assert api.c.delete(f"{B}/images/{a['id']}", headers=api.h(rec)).status_code == 403
    assert api.c.get(f"{B}/images/../../etc/passwd", headers=api.h(tok)).status_code in (404, 422)


@needs_ocr
def test_baca_job_koreksi_konfirmasi_dan_audit(api):
    tok = api.owner()
    a = _upload(api, tok, fx.build_form())
    r = api.c.post(f"{B}/read", headers=api.h(tok), json={"module": "scm", "scope": "p1", "ids": [a["id"]], "roster": ROSTER})
    assert r.status_code == 200, r.text
    st = wait_job(api, tok, r.json()["job_id"])
    assert st["status"] == "done" and st["result"]["results"][0]["ok"] and st["result"]["results"][0]["rows"] == 8
    det = api.c.get(f"{B}/images/{a['id']}", headers=api.h(tok)).json()
    assert det["status"] == "sudah_dibaca" and det["tanggal"] == "2026-11-12"
    rows = det["result"]["rows"]
    assert [r["status"] for r in rows] == ["H", "H", "H", "I", "S", "H", "A", "H"]
    # gambar milik proyek lain tidak bisa dibaca lewat lingkup yang salah
    salah = api.c.post(f"{B}/read", headers=api.h(tok), json={"module": "scm", "scope": "p2", "ids": [a["id"]], "roster": []})
    assert salah.status_code == 404
    dio = next(r for r in rows if r["nama"].startswith("DIO"))
    dio.update(karyawan_id="i:9", nama_match="DIO FANJUDHA", perlu_review=False, match_kind="manual")  # dicek pengguna
    assert api.c.put(f"{B}/images/{a['id']}", headers=api.h(tok), json={"tanggal": "2026-11-12", "rows": rows}).status_code == 200
    assert api.c.post(f"{B}/images/{a['id']}/confirm", headers=api.h(tok), json={"tanggal": "", "rows": rows}).status_code == 400
    ok = api.c.post(f"{B}/images/{a['id']}/confirm", headers=api.h(tok), json={"tanggal": "2026-11-12", "rows": rows, "written": 7})
    assert ok.status_code == 200 and ok.json()["image"]["status"] == "sudah_dicek" and ok.json()["aliases"] >= 1
    actions = [x["action"] for x in api.audit(tok)]
    assert {"absen_ocr_uploaded", "absen_ocr_read", "absen_ocr_confirmed"} <= set(actions)
    detail = " ".join(x["detail"] for x in api.audit(tok) if x["action"].startswith("absen_ocr"))
    assert "BUDI" not in detail and "SITI" not in detail  # audit memuat jumlah, bukan nama karyawan
    assert api.c.delete(f"{B}/images/{a['id']}", headers=api.h(tok)).status_code == 200
    assert api.c.get(f"{B}/images/{a['id']}", headers=api.h(tok)).status_code == 404


def test_status_ocr_dan_validasi_baca(api):
    tok = api.owner()
    s = api.c.get(f"{B}/status", headers=api.h(tok)).json()
    assert {"ok", "installed", "lang", "retention_days"} <= set(s)
    assert api.c.post(f"{B}/read", headers=api.h(tok), json={"module": "scm", "scope": "p1", "ids": []}).status_code == 400
    assert api.c.post(f"{B}/read", headers=api.h(tok), json={"module": "xx", "scope": "p1", "ids": ["a" * 32]}).status_code in (400, 404, 503)
