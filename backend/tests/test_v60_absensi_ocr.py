"""V60 — Absensi OCR: mesin baca form, pencocokan nama, penyimpanan, alias, pembersihan (tanpa FastAPI).

Butuh PaddleOCR (pip install -r requirements.txt) untuk uji pembacaan; tanpa itu uji tersebut dilewati.
"""
from __future__ import annotations

import io
import os
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest
from PIL import Image

BACKEND = Path(__file__).resolve().parents[1]
for p in (str(BACKEND), str(Path(__file__).resolve().parent)):
    if p not in sys.path:
        sys.path.insert(0, p)

import v60_ocr_fixture as fx  # noqa: E402

from app.domains.absensi_ocr import engine as ocr  # noqa: E402
from app.domains.absensi_ocr import store  # noqa: E402

needs_ocr = pytest.mark.skipif(not ocr.ocr_available(), reason="PaddleOCR belum terpasang")

ROSTER = [{"id": "i:0", "nama": "BUDI SANTOSO"}, {"id": "i:1", "nama": "SITI AMINAH"}, {"id": "i:2", "nama": "DIO FANJUDHA"},
          {"id": "i:3", "nama": "AGUS WIJAYA"}, {"id": "i:4", "nama": "RINA MARLINA"}, {"id": "i:5", "nama": "EKO PRASETYO"},
          {"id": "i:7", "nama": "LINA SARI"}]


def _by_name(res, name):
    return next(r for r in res["rows"] if r["nama"].startswith(name))


# ---------------------------------------------------------------- parsing murni
def test_parse_tanggal_dan_keterangan():
    assert ocr.parse_tanggal("ABSENSI 12-11-2026") == "2026-11-12"
    assert ocr.parse_tanggal("tgl 5/3/2027") == "2027-03-05"
    assert ocr.parse_tanggal("31-13-2026") == "" and ocr.parse_tanggal("tanpa tanggal") == ""
    r = ocr.new_row()
    ocr.parse_keterangan("phl 8.00 - 10.00 lembur 2 jam", r)
    assert (r["jenis"], r["jam_mulai"], r["jam_selesai"], r["lembur_jam"]) == ("PHL_JAM", "08:00", "10:00", 2)
    r = ocr.new_row()
    ocr.parse_keterangan("PHL 1 HARI", r)
    assert r["jenis"] == "PHL_1_HARI"
    r = ocr.new_row()
    ocr.parse_keterangan("alpa", r)
    assert r["jenis"] == "ALPHA"


def test_telat_menit_bentuk_yang_dikenal():
    assert ocr.telat_menit("15") == 15 and ocr.telat_menit("15 MENIT") == 15 and ocr.telat_menit("1:20") == 80
    assert ocr.telat_menit("") == 0 and ocr.telat_menit("abc") == 0
    assert ocr.telat_menit("700") == 600  # dibatasi 10 jam
    assert ocr.telat_menit("9999") == 0  # 4 digit tanpa satuan dianggap tak terbaca, bukan ditebak


def test_status_dan_penanda_baris_janggal():
    r = ocr.new_row()
    r["clock_in"] = r["clock_out"] = True
    ocr.derive_status(r)
    assert r["status"] == "H" and not r["perlu_review"]
    r = ocr.new_row()
    r["clock_in"] = True
    ocr.derive_status(r)
    assert r["status"] == "H" and r["perlu_review"]  # hanya clock-in
    r = ocr.new_row()
    r["clock_in"] = r["clock_out"] = r["alpha"] = True
    ocr.derive_status(r)
    assert r["perlu_review"]  # hadir + tidak masuk bersamaan
    r = ocr.new_row()
    ocr.derive_status(r)
    assert r["status"] == "" and r["perlu_review"]
    r = ocr.new_row()
    r["sakit"] = True
    ocr.parse_keterangan("IZIN", r)
    ocr.derive_status(r)
    assert r["perlu_review"]  # keterangan IZIN tapi kolom Sakit


def test_pencocokan_nama_dan_alias():
    m = ocr.Matcher([{"id": "a", "nama": "DIO FANJUDHA", "aliases": ["DIO FANDJUDA"]}, {"id": "b", "nama": "SITI AMINAH"}])
    k, s = m.match("Dio Fandjuda")
    assert k["id"] == "a" and s == 1.0
    k, s = m.match("SIT AMINAH")
    assert k["id"] == "b" and 0.85 < s < 1
    k, s = m.match("ORANG LAIN SEKALI")
    assert s < 0.5
    assert ocr.Matcher([]).match("X") == (None, 0.0)


# ---------------------------------------------------------------- pembacaan gambar
@needs_ocr
def test_scan_form_sintetis():
    res = ocr.scan(fx.build_form(), roster=ROSTER)
    assert res["tanggal"] == "2026-11-12" and not res["warnings"]
    assert len(res["rows"]) == 8
    assert [r["status"] for r in res["rows"]] == ["H", "H", "H", "I", "S", "H", "A", "H"]
    assert _by_name(res, "BUDI")["karyawan_id"] == "i:0"
    phl = _by_name(res, "DIO")
    # 2.0: ejaan beda → kandidat terdekat tetap dipilih, tetapi berlabel "Mirip" (kuning, perlu dicek)
    assert phl["jenis"] == "PHL_1_HARI" and phl["karyawan_id"] == "i:2" and phl["match_kind"] == "similar" and phl["perlu_review"]
    assert _by_name(res, "BUDI")["match_kind"] == "exact" and not _by_name(res, "BUDI")["perlu_review"]
    jam = _by_name(res, "EKO")
    assert (jam["jenis"], jam["jam_mulai"], jam["jam_selesai"], jam["lembur_jam"]) == ("PHL_JAM", "08:00", "10:00", 2)
    asing = _by_name(res, "TONO")
    # 2.0: tidak ada di daftar → pilihan otomatis "+ Karyawan baru" (bukan "lewati"), berlabel kuning
    assert asing["karyawan_id"] == "__new" and asing["match_kind"] == "new" and asing["perlu_review"]


@needs_ocr
def test_scan_baris_terakhir_terpotong_tetap_terbaca():
    res = ocr.scan(fx.build_form(cut_last_line=True), roster=ROSTER)
    assert len(res["rows"]) == 8 and res["rows"][-1]["status"] == "H"


@needs_ocr
def test_scan_clock_in_saja_ditandai():
    rows = [{"nama": "BUDI SANTOSO", "st": "H"}, {"nama": "SITI AMINAH", "st": "H", "only_in": True}, {"nama": "LINA SARI", "st": "I"}]
    res = ocr.scan(fx.build_form(rows), roster=ROSTER)
    assert res["rows"][1]["status"] == "H" and res["rows"][1]["perlu_review"]
    assert any("clock" in a for a in res["rows"][1]["alasan"])


def test_gambar_bukan_tabel_ditolak_dengan_pesan_jelas():
    blank = io.BytesIO()
    Image.new("RGB", (400, 300), "white").save(blank, format="PNG")
    with pytest.raises(ocr.OcrError) as e:
        ocr.scan(blank.getvalue())
    assert "Tabel tidak terdeteksi" in str(e.value)
    with pytest.raises(ocr.OcrError):
        ocr.scan(b"bukan gambar")


def test_clean_rows_menurunkan_status_dan_membatasi_input():
    rows = ocr.clean_rows([{"nama": " budi\x00 ", "clock_in": True, "clock_out": True, "status": "A", "karyawan_id": "i:0<script>",
                            "keterangan": "phl 1 hari"}, "bukan dict", {"nama": "X" * 500, "izin": True}])
    assert rows[0]["nama"] == "BUDI" and rows[0]["status"] == "H" and rows[0]["jenis"] == "PHL_1_HARI"
    assert "<" not in rows[0]["karyawan_id"]
    assert len(rows) == 2 and len(rows[1]["nama"]) == 80 and rows[1]["status"] == "I"


# ---------------------------------------------------------------- penyimpanan
def _conn(tmp_path: Path):
    from conftest import pg_connect
    conn = pg_connect()
    store.init_tables(conn)
    return conn


def test_unggah_dedupe_tolak_bukan_gambar_dan_file_acak(tmp_path):
    conn = _conn(tmp_path)
    raw = fx.build_form()
    a = store.add_image(conn, tmp_path, "scm", "proj1", "SITE A", "form.png", raw, "budi")
    b = store.add_image(conn, tmp_path, "scm", "proj1", "SITE A", "salinan.png", raw, "budi")
    c = store.add_image(conn, tmp_path, "scm", "proj2", "SITE A", "form.png", raw, "budi")  # proyek lain: boleh
    assert a["duplicate"] is False and b["duplicate"] is True and b["id"] == a["id"] and c["id"] != a["id"]
    files = sorted(p.name for p in (tmp_path / "absensi_ocr").iterdir())
    assert len(files) == 2 and all(f.endswith(".png") and "form" not in f for f in files)
    with pytest.raises(store.StoreError):
        store.add_image(conn, tmp_path, "scm", "proj1", "", "x.png", b"%PDF-1.4 bukan gambar", "budi")
    with pytest.raises(store.StoreError):
        store.add_image(conn, tmp_path, "xx", "proj1", "", "x.png", raw, "budi")
    with pytest.raises(store.StoreError):
        store.add_image(conn, tmp_path, "scm", "../etc", "", "x.png", raw, "budi")
    items = store.list_images(conn, "scm", "proj1")
    assert len(items) == 1 and items[0]["status"] == "belum_dibaca" and "result" not in items[0]
    assert store.list_images(conn, "gw", "proj1") == []  # terpisah per modul


@needs_ocr
def test_baca_koreksi_konfirmasi_dan_alias_dipelajari(tmp_path):
    conn = _conn(tmp_path)
    img = store.add_image(conn, tmp_path, "scm", "p1", "SITE A", "form.png", fx.build_form(), "budi")
    roster = [{"id": "i:0", "nama": "BUDI SANTOSO"}, {"id": "i:2", "nama": "DIO FANJUDHA"}, {"id": "i:3", "nama": "TONO HARTONO"}]
    det = store.read_image(conn, tmp_path, img["id"], roster, "eng")
    assert det["status"] == "sudah_dibaca" and det["tanggal"] == "2026-11-12" and det["rows"] == 8 and det["perlu_review"] >= 1
    rows = det["result"]["rows"]
    tono = next(r for r in rows if r["nama"].startswith("TONO"))
    assert tono["karyawan_id"] == "i:3"  # TONO HARTONO ada di daftar sekarang
    # pengguna memilih ejaan lain: baris "DIO FANDJUDA" ditautkan ke "DIO FANJUDHA"
    dio = next(r for r in rows if r["nama"].startswith("DIO"))
    dio.update(karyawan_id="i:2", nama_match="DIO FANJUDHA", perlu_review=False, match_kind="manual")  # dicek pengguna
    saved = store.save_edits(conn, img["id"], "2026-11-12", rows)
    assert saved["status"] == "sudah_dibaca" and saved["rows"] == 8
    with pytest.raises(store.StoreError):
        store.confirm(conn, img["id"], "", rows, "budi")  # tanggal wajib
    done = store.confirm(conn, img["id"], "2026-11-12", rows, "budi", written=7)
    assert done["image"]["status"] == "sudah_dicek" and done["aliases"] >= 1 and done["image"]["checked_by"] == "budi"
    assert done["image"]["result"]["written"] == 7
    # gambar berikutnya: ejaan yang sama langsung cocok lewat alias
    full = store.roster_with_aliases(conn, "scm", "SITE A", roster)
    assert next(k for k in full if k["id"] == "i:2")["aliases"] == ["DIO FANDJUDA"]
    assert store.roster_with_aliases(conn, "scm", "SITE B", roster)[1]["aliases"] == []  # alias per site


@needs_ocr
def test_baca_paksa_tanggal_dan_gambar_hilang(tmp_path):
    conn = _conn(tmp_path)
    img = store.add_image(conn, tmp_path, "gw", "sub_pagi_", "GW SUB", "form.png", fx.build_form(date_text="tidak jelas"), "budi")
    det = store.read_image(conn, tmp_path, img["id"], [], "eng", force_date="2026-11-30")
    assert det["tanggal"] == "2026-11-30" and not any("tanggal di header" in w for w in det["result"]["warnings"])
    with pytest.raises(store.StoreError):
        store.read_image(conn, tmp_path, img["id"], [], "eng", force_date="30/11/2026")
    next((tmp_path / "absensi_ocr").iterdir()).unlink()
    with pytest.raises(store.StoreError) as e:
        store.read_image(conn, tmp_path, img["id"], [], "eng")
    assert e.value.status == 410


def test_hapus_dan_pembersihan_berdasarkan_umur(tmp_path):
    conn = _conn(tmp_path)
    old = store.add_image(conn, tmp_path, "scm", "p", "", "a.png", fx.build_form(date_text="01-01-2026"), "u")
    new = store.add_image(conn, tmp_path, "scm", "p", "", "b.png", fx.build_form(date_text="02-01-2026"), "u")
    cutoff = (datetime.now(timezone.utc) - timedelta(days=100)).isoformat()
    conn.execute("UPDATE absen_ocr_images SET uploaded_at=? WHERE id=?", (cutoff, old["id"]))
    assert store.purge_older_than(conn, tmp_path, 0) == 0  # 0 = tidak pernah
    assert store.purge_older_than(conn, tmp_path, 90) == 1
    assert [i["id"] for i in store.list_images(conn, "scm", "p")] == [new["id"]]
    assert len(list((tmp_path / "absensi_ocr").iterdir())) == 1
    store.delete_image(conn, tmp_path, new["id"])
    assert list((tmp_path / "absensi_ocr").iterdir()) == []
    with pytest.raises(store.StoreError) as e:
        store.get_image(conn, new["id"])
    assert e.value.status == 404
    with pytest.raises(store.StoreError):
        store.get_image(conn, "../../etc/passwd")


def test_sanitize_roster():
    out = store.sanitize_roster([{"id": "i:1<>", "nama": " Budi\x00 "}, {"nama": ""}, "x", {"id": "g|P", "nama": "A" * 200}])
    assert out[0] == {"id": "i:1", "nama": "Budi"} and len(out) == 2 and len(out[1]["nama"]) == 80
    assert store.sanitize_roster("bukan list") == []


# ---------------------------------------------------------------- 2.0: label Cocok / Mirip / Karyawan baru
def _classified(nama, roster, **marks):
    r = ocr.new_row(1)
    r.update(nama=nama, clock_in=True, clock_out=True, **marks)
    ocr.classify_name(r, ocr.Matcher(roster))
    return r


def test_label_cocok_mirip_karyawan_baru_tanpa_lewati():
    roster = [{"id": "i:0", "nama": "SITI AMINAH"}, {"id": "i:1", "nama": "BUDI SANTOSO", "aliases": ["BUDl SANTOS0"]}]
    cocok = _classified("siti  aminah", roster)
    assert (cocok["karyawan_id"], cocok["match_kind"], cocok["perlu_review"]) == ("i:0", "exact", False)
    alias = _classified("BUDl SANTOS0", roster)  # ejaan yang pernah dikoreksi → langsung cocok
    assert (alias["karyawan_id"], alias["match_kind"], alias["perlu_review"]) == ("i:1", "exact", False)
    mirip = _classified("SITI AMINA", roster)
    assert (mirip["karyawan_id"], mirip["nama_match"], mirip["match_kind"]) == ("i:0", "SITI AMINAH", "similar")
    assert mirip["perlu_review"] and "mirip" in mirip["alasan"][0]
    baru = _classified("JOKO WIDODO", roster)
    assert (baru["karyawan_id"], baru["match_kind"], baru["perlu_review"]) == ("__new", "new", True)
    kosong = _classified("JOKO", [])  # daftar karyawan proyek kosong → karyawan baru
    assert kosong["karyawan_id"] == "__new" and kosong["match_kind"] == "new"
    tak_terbaca = _classified("", roster)
    assert (tak_terbaca["karyawan_id"], tak_terbaca["match_kind"], tak_terbaca["perlu_review"]) == ("__new", "unread", True)


def test_clean_rows_menyimpan_label_dan_data_karyawan_baru():
    rows = ocr.clean_rows([{"nama": "joko", "karyawan_id": "__new", "match_kind": "new", "nik_baru": "3573-0000-0000-0009",
                            "tipe_baru": "phl", "perlu_review": True, "alasan": ["x"]}, {"match_kind": "aneh", "tipe_baru": "BOS"}])
    assert (rows[0]["karyawan_id"], rows[0]["match_kind"], rows[0]["nik_baru"], rows[0]["tipe_baru"]) == ("__new", "new", "3573000000000009", "PHL")
    assert rows[1]["match_kind"] == "" and rows[1]["tipe_baru"] == ""


def test_alias_hanya_dari_baris_yang_sudah_dicek(tmp_path):
    conn = _conn(tmp_path)
    rows = [{"nama": "SITI AMINA", "karyawan_id": "i:0", "nama_match": "SITI AMINAH", "perlu_review": True},
            {"nama": "BUDl SANTOS0", "karyawan_id": "i:1", "nama_match": "BUDI SANTOSO", "perlu_review": False}]
    assert store.learn_aliases(conn, "scm", "SITE", "budi", rows) == 1
