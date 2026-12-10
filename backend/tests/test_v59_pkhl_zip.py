"""V59 Bagian A — Import PKHL harian dari ZIP.

Bagian 1: modul murni ``pkhl_zip`` (ekstraksi aman + pembacaan PDF).
Bagian 2 (di bawah): endpoint, Master Data, persetujuan, lampiran, retensi — memerlukan aplikasi lengkap.
Uji manual dengan ZIP contoh asli: setel PKHL_SAMPLE_ZIP=/path/kehadiran-....zip (dilewati bila tidak ada).
"""
from __future__ import annotations

import io
import os
import sys
import zipfile
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent))

from v59_fixtures import JPG, folder_files, make_pdf, make_zip  # noqa: E402

from app.domains.documents import contract_reader  # noqa: E402
from app.domains.pkhl import zip_reader as pkhl_zip  # noqa: E402

NIK1, NIK2 = "3500000000000001", "3500000000000002"
LIM = dict(max_zip_bytes=200 << 20, max_file_bytes=15 << 20)


def _rows(raw: bytes):
    scan = pkhl_zip.scan_zip(raw, **LIM)
    return scan, {f: pkhl_zip.read_folder(x, contract_reader.extract_text) for f, x in scan.folders.items()}


def test_normal_zip_reads_contract_and_statement():
    scan, rows = _rows(make_zip({NIK1: folder_files(NIK1), NIK2: folder_files(NIK2, name="SITI AMINAH")}))
    assert set(rows) == {NIK1, NIK2} and scan.total_files == 10 and not scan.skipped
    r = rows[NIK1]
    assert r["status"] == "" and r["nik"] == NIK1
    d = r["data"]
    assert d["number"] == "100001/XII/2026/PKHL/HRD-SIG/GYC02" and d["name"] == "BUDI SANTOSO"
    assert d["work_date"] == "2026-12-04" and d["site"] == "JNT CARGO MADIUN" and d["daily_wage"] == 85000
    assert d["gender"] == "Laki-laki" and d["phone"] == "081234567890" and d["hours"] == "07:00-19:00"
    assert (d["bank_name"], d["bank_account_number"], d["bank_account_holder"]) == ("BNI", "1234567890", "BUDI SANTOSO")
    assert (d["place_of_birth"], d["date_of_birth"]) == ("Madiun", "1997-04-12")
    assert sorted(a["kind"] for a in r["attachments"]) == ["foto_masuk", "kontrak", "ktp", "perjanjian_bersama", "surat_pernyataan"]


def test_parent_folder_is_stripped():
    _, rows = _rows(make_zip({NIK1: folder_files(NIK1)}, parent="kehadiran-18085"))
    assert set(rows) == {NIK1} and rows[NIK1]["status"] == ""


def test_invalid_folder_nik_and_missing_contract():
    files = folder_files(NIK2)
    files.pop("kontrak.pdf")
    _, rows = _rows(make_zip({"12345": folder_files(NIK1), NIK2: files}))
    assert rows["12345"]["status"] == "error" and "format nik salah" in rows["12345"]["reason"].lower()
    assert rows[NIK2]["status"] == "error" and "Kontrak tidak ada" in rows[NIK2]["reason"]


def test_nik_conflict_between_folder_and_pdf():
    _, rows = _rows(make_zip({NIK1: folder_files(NIK1, surat_nik=NIK2)}))
    r = rows[NIK1]
    assert r["status"] == "conflict" and "surat pernyataan" in r["reason"]
    assert NIK2 not in r["reason"]  # NIK disamarkan di pesan


def test_fake_extension_and_junk_files_reported():
    files = folder_files(NIK1)
    files["ktp.jpg"] = b"MZ\x90\x00 bukan gambar"
    files["catatan.txt"] = b"halo"
    raw = make_zip({NIK1: files}, extra={"__MACOSX/._x": b"x", f"{NIK1}/.DS_Store": b"x"})
    scan, rows = _rows(raw)
    reasons = {s["file"]: s["reason"] for s in scan.skipped}
    assert "ekstensi palsu" in reasons[f"{NIK1}/ktp.jpg"]
    assert "tidak didukung" in reasons[f"{NIK1}/catatan.txt"]
    assert not any("MACOSX" in k or "DS_Store" in k for k in reasons)
    assert "ktp" not in {a["kind"] for a in rows[NIK1]["attachments"]}


def _raw_zip(entries: list[tuple[zipfile.ZipInfo | str, bytes]]) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        for info, data in entries:
            z.writestr(info, data)
    return buf.getvalue()


@pytest.mark.parametrize("name", ["../evil.pdf", "/etc/passwd.pdf", f"{NIK1}/../../x.pdf", "C:/win/x.pdf"])
def test_zip_slip_rejected(name):
    with pytest.raises(pkhl_zip.ZipRejected):
        pkhl_zip.scan_zip(_raw_zip([(name, make_pdf(["x"]))]), **LIM)


def test_symlink_rejected():
    info = zipfile.ZipInfo(f"{NIK1}/kontrak.pdf")
    info.external_attr = (0o120777 << 16)
    with pytest.raises(pkhl_zip.ZipRejected, match="symlink"):
        pkhl_zip.scan_zip(_raw_zip([(info, b"/etc/passwd")]), **LIM)


def test_zip_bomb_rejected():
    bomb = b"\x00" * (20 << 20)  # 20 MB nol → terkompresi sangat kecil
    with pytest.raises(pkhl_zip.ZipRejected, match="zip bomb"):
        pkhl_zip.scan_zip(_raw_zip([(f"{NIK1}/kontrak.pdf", b"%PDF-" + bomb)]), max_zip_bytes=200 << 20, max_file_bytes=50 << 20)


def test_limits_size_and_count():
    with pytest.raises(pkhl_zip.ZipRejected, match="Ukuran ZIP"):
        pkhl_zip.scan_zip(b"PK" + b"x" * 2000, max_zip_bytes=1000, max_file_bytes=500)
    raw = _raw_zip([(f"{NIK1}/f{i}.jpg", JPG) for i in range(6)])
    with pytest.raises(pkhl_zip.ZipRejected, match="melebihi batas 5 file"):
        pkhl_zip.scan_zip(raw, max_files=5, **LIM)


def test_not_a_zip():
    with pytest.raises(pkhl_zip.ZipRejected):
        pkhl_zip.scan_zip(b"%PDF-1.4 bukan zip", **LIM)


def test_stage_files_uses_random_names(tmp_path):
    scan = pkhl_zip.scan_zip(make_zip({NIK1: folder_files(NIK1)}), **LIM)
    man = pkhl_zip.stage_files(scan.folders[NIK1], tmp_path / "s")
    assert set(man) == {"kontrak", "surat_pernyataan", "perjanjian_bersama", "ktp", "foto_masuk"}
    for m in man.values():
        assert len(m["stored"].split(".")[0]) == 32 and (tmp_path / "s" / m["stored"]).is_file()
        assert "/" not in m["stored"] and NIK1 not in m["stored"]


@pytest.mark.skipif(not os.environ.get("PKHL_SAMPLE_ZIP"), reason="setel PKHL_SAMPLE_ZIP untuk uji manual ZIP contoh")
def test_manual_sample_zip():
    _, rows = _rows(Path(os.environ["PKHL_SAMPLE_ZIP"]).read_bytes())
    assert set(rows) == {"3502021204970001", "3519051009040002", "3519051505020001", "3577012403950002"}
    assert all(r["status"] == "" and r["data"]["work_date"] == "2026-12-04" for r in rows.values())


# =============================================================================================
# Bagian 2 — endpoint (aplikasi lengkap)
# =============================================================================================
import time  # noqa: E402

from conftest import Api, load_app  # noqa: E402


def wait_job(api, token, job_id, timeout=20.0):
    t0 = time.time()
    while time.time() - t0 < timeout:
        r = api.c.get(f"/api/v1/jobs/{job_id}", headers=api.h(token))
        assert r.status_code == 200, r.text
        st = r.json()
        if st["status"] in ("done", "failed", "cancelled"):
            return st
        time.sleep(0.05)
    raise AssertionError("job tidak selesai")


def preview(api, token, raw, name="kehadiran.zip"):
    r = api.c.post("/api/v1/pkhl/import-zip", headers=api.h(token), data={"dry_run": "true"},
                   files={"file": (name, raw, "application/zip")})
    assert r.status_code == 200, r.text
    st = wait_job(api, token, r.json()["job_id"])
    assert st["status"] == "done", st
    return st


def submit(api, token, tok, sites=None):
    r = api.c.post("/api/v1/pkhl/import-zip/submit", headers=api.h(token), json={"token": tok, "sites": sites or {}})
    if r.status_code != 200 or "job_id" not in r.json():
        return r
    return wait_job(api, token, r.json()["job_id"])


@pytest.fixture()
def app(tmp_path, monkeypatch):
    main, client = load_app(tmp_path, monkeypatch)
    api = Api(main, client)
    owner = api.owner()
    with main.db() as conn:
        main.canonical_site(conn, "JNT CARGO MADIUN")
    return main, api, owner


def _emp(main, nik):
    with main.db() as conn:
        return conn.execute("SELECT * FROM employees WHERE nik=?", (nik,)).fetchone()


def test_preview_then_apply_creates_employee_pkhl_and_attachments(app):
    main, api, owner = app
    raw = make_zip({NIK1: folder_files(NIK1)}, parent="kehadiran-18085")
    st = preview(api, owner, raw)
    assert (st["stage_no"], st["stage_total"]) == (5, 5)
    res = st["result"]
    row = res["rows"][0]
    assert row["status"] == "new_employee" and row["site_registered"] and row["site"] == "JNT CARGO MADIUN"
    assert NIK1 not in str(res) and "1234567890" not in str(res)        # NIK & rekening disamarkan
    assert row["nik"].startswith("3500") and "•" in row["nik"]
    done = submit(api, owner, res["token"])
    assert done["status"] == "done", done
    assert (done["stage_no"], done["stage_total"]) == (3, 3)
    assert done["result"]["employees_created"] == 1 and done["result"]["pkhl_saved"] == 1 and done["result"]["attachments_saved"] == 4
    assert done["message"].startswith("Selesai 1/1 — 1 karyawan baru, 1 PKHL, 4 lampiran")
    e = _emp(main, NIK1)
    assert e["employment_type"] == "PHL" and e["is_active"] == 1 and e["site_name"] == "JNT CARGO MADIUN"
    assert (e["employee_name"], e["gender"], e["place_of_birth"], e["date_of_birth"]) == ("BUDI SANTOSO", "Laki-laki", "Madiun", "1997-04-12")
    assert (e["bank_name"], e["bank_account_number"], e["phone_number"]) == ("BNI", "1234567890", "081234567890")
    with main.db() as conn:
        doc = conn.execute("SELECT * FROM pkhl_documents WHERE employee_id=?", (e["id"],)).fetchone()
        assert doc["work_date"] == "2026-12-04" and doc["contract_number"].startswith("100001/")
        hist = conn.execute("SELECT note FROM employee_history WHERE employee_id=? AND action='created'", (e["id"],)).fetchone()
        assert "Impor ZIP PKHL" in hist["note"]
        assert conn.execute("SELECT COUNT(*) FROM audit_log WHERE action='employee_created_from_pkhl_zip'").fetchone()[0] == 1
    assert not (main.PKHL_STAGING_DIR / res["token"]).exists()          # file sementara dibersihkan
    # lampiran bisa dibuka: JPG tampil gambar, PDF inline
    items = api.c.get(f"/api/v1/shelter/employees/{e['id']}/pkhl-attachments", headers=api.h(owner)).json()["items"]
    atts = items[doc["id"]]
    assert {a["kind"] for a in atts} == {"ktp", "foto_masuk", "surat_pernyataan", "perjanjian_bersama"}
    ktp = next(a for a in atts if a["kind"] == "ktp")
    r = api.c.get(f"/api/v1/shelter/pkhl-attachments/{ktp['id']}/file", headers=api.h(owner))
    assert r.status_code == 200 and r.headers["content-type"] == "image/jpeg" and r.content.startswith(b"\xff\xd8")
    sp = next(a for a in atts if a["kind"] == "surat_pernyataan")
    r = api.c.get(f"/api/v1/shelter/pkhl-attachments/{sp['id']}/file", headers=api.h(owner))
    assert r.status_code == 200 and r.headers["content-type"] == "application/pdf" and "inline" in r.headers["content-disposition"]
    with main.db() as conn:
        assert conn.execute("SELECT COUNT(*) FROM audit_log WHERE action='pkhl_attachment_opened'").fetchone()[0] == 2


def test_existing_employee_not_overwritten_next_day_new_pkhl_and_reimport_duplicate(app):
    main, api, owner = app
    eid = api.employee(owner, employee_name="BUDI LAMA", employment_type="PHL", nik=NIK1, phone_number="089990001", site_name="JNT CARGO MADIUN")
    st = preview(api, owner, make_zip({NIK1: folder_files(NIK1)}))
    row = st["result"]["rows"][0]
    assert row["status"] == "completed"                                   # rekening dll. kosong → dilengkapi
    assert any("No. HP" in w for w in row["warnings"])                    # HP beda → peringatan, tidak ditimpa
    assert submit(api, owner, st["result"]["token"])["status"] == "done"
    e = _emp(main, NIK1)
    assert e["employee_name"] == "BUDI LAMA" and e["phone_number"] == "089990001" and e["bank_account_number"] == "1234567890"
    # hari berikutnya → PKHL baru
    nxt = folder_files(NIK1, number="100002/XII/2026/PKHL/HRD-SIG/GYC02", tanggal="05/12/2026")
    st2 = preview(api, owner, make_zip({NIK1: nxt}))
    assert st2["result"]["rows"][0]["status"] == "new_pkhl"
    assert submit(api, owner, st2["result"]["token"])["result"]["pkhl_saved"] == 1
    # impor ulang file yang sama → duplikat, tidak ada yang diterapkan
    st3 = preview(api, owner, make_zip({NIK1: nxt}))
    assert st3["result"]["rows"][0]["status"] == "duplicate"
    r = submit(api, owner, st3["result"]["token"])
    assert r.status_code == 200 and r.json()["nothing_to_apply"]
    with main.db() as conn:
        assert conn.execute("SELECT COUNT(*) FROM pkhl_documents WHERE employee_id=?", (eid,)).fetchone()[0] == 2


def test_site_unregistered_must_be_chosen(app):
    main, api, owner = app
    st = preview(api, owner, make_zip({NIK2: folder_files(NIK2, site="JNT CARGO PONOROGO")}))
    row = st["result"]["rows"][0]
    assert row["status"] == "new_employee" and not row["site_registered"]
    assert any("Site belum terdaftar" in w for w in row["warnings"])
    r = submit(api, owner, st["result"]["token"])
    assert r.status_code == 400 and "Pilih site" in r.json()["detail"]
    done = submit(api, owner, st["result"]["token"], {row["key"]: {"name": "JNT CARGO PONOROGO", "create": True}})
    assert done["status"] == "done" and _emp(main, NIK2)["site_name"] == "JNT CARGO PONOROGO"


def test_conflicts_reguler_and_nik_mismatch(app):
    main, api, owner = app
    api.employee(owner, employee_name="REG", employment_type="Reguler", nik=NIK1)
    st = preview(api, owner, make_zip({NIK1: folder_files(NIK1), NIK2: folder_files(NIK2, surat_nik=NIK1)}))
    rows = {r["key"]: r for r in st["result"]["rows"]}
    assert sorted(r["status"] for r in rows.values()) == ["conflict", "conflict"]
    assert st["result"]["counts"]["conflict"] == 2


def test_approval_flow_approve_and_reject(app):
    main, api, owner = app
    _, maker = api.user(owner, "maker1", "relation_officer")
    _, checker = api.user(owner, "checker1", "relation_officer")
    st = preview(api, maker, make_zip({NIK1: folder_files(NIK1)}))
    pend = submit(api, maker, st["result"]["token"])
    assert pend["status"] == "done" and pend["result"]["pending"]
    assert _emp(main, NIK1) is None and (main.PKHL_STAGING_DIR / st["result"]["token"]).exists()
    req_id = pend["result"]["request_id"]
    r = api.c.post(f"/api/v1/approvals/requests/{req_id}/decide", headers=api.h(checker), json={"decision": "approve"})
    assert r.status_code == 200 and "job_id" in r.json(), r.text
    done = wait_job(api, checker, r.json()["job_id"])
    assert done["status"] == "done" and done["result"]["employees_created"] == 1, done
    assert _emp(main, NIK1) is not None
    # tolak → file sementara dihapus
    st2 = preview(api, maker, make_zip({NIK2: folder_files(NIK2)}))
    pend2 = submit(api, maker, st2["result"]["token"])
    r = api.c.post(f"/api/v1/approvals/requests/{pend2['result']['request_id']}/decide", headers=api.h(checker), json={"decision": "reject"})
    assert r.status_code == 200 and _emp(main, NIK2) is None
    assert not (main.PKHL_STAGING_DIR / st2["result"]["token"]).exists()


def test_site_access_and_other_user_token(app):
    main, api, owner = app
    eid = api.employee(owner, employee_name="X", employment_type="PHL", nik=NIK1, site_name="JNT CARGO MADIUN")
    assert submit(api, owner, preview(api, owner, make_zip({NIK1: folder_files(NIK1)}))["result"]["token"])["status"] == "done"
    _, other = api.user(owner, "lain2", "relation_officer", site_scope=["GW SEA"])
    nxt = folder_files(NIK1, number="100009/XII/2026/PKHL/HRD-SIG/GYC02", tanggal="06/12/2026")
    st = preview(api, other, make_zip({NIK1: nxt}))
    assert st["result"]["rows"][0]["status"] == "conflict"                 # di luar site akun
    st_owner = preview(api, owner, make_zip({NIK2: folder_files(NIK2)}))
    r = api.c.post("/api/v1/pkhl/import-zip/submit", headers=api.h(other), json={"token": st_owner["result"]["token"]})
    assert r.status_code == 404                                            # token milik akun lain
    items = api.c.get(f"/api/v1/shelter/employees/{eid}/pkhl-attachments", headers=api.h(owner)).json()["items"]
    att = next(iter(items.values()))[0]
    assert api.c.get(f"/api/v1/shelter/pkhl-attachments/{att['id']}/file", headers=api.h(other)).status_code == 404
    assert api.c.get(f"/api/v1/shelter/pkhl-attachments/{att['id']}/file", headers=api.h(owner)).status_code == 200


def test_zip_rejected_reported_as_failed_job(app):
    main, api, owner = app
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("../evil.pdf", make_pdf(["x"]))
    r = api.c.post("/api/v1/pkhl/import-zip", headers=api.h(owner), data={"dry_run": "true"},
                   files={"file": ("x.zip", buf.getvalue(), "application/zip")})
    st = wait_job(api, owner, r.json()["job_id"])
    assert st["status"] == "failed" and "tidak diizinkan" in st["message"]


def test_retention_six_months_keeps_master_and_latest_ktp(app, monkeypatch):
    main, api, owner = app
    old = folder_files(NIK1, number="200001/V/2026/PKHL/HRD-SIG/GYC02", tanggal="01/03/2026")
    new = folder_files(NIK1, number="200002/XII/2026/PKHL/HRD-SIG/GYC02", tanggal="04/12/2026")
    old["ktp.jpg"] = old["ktp.jpg"] + b"old"
    other = folder_files(NIK2, number="200003/V/2026/PKHL/HRD-SIG/GYC02", tanggal="02/03/2026")
    for z in ({NIK1: old, NIK2: other}, {NIK1: new}):
        assert submit(api, owner, preview(api, owner, make_zip(z))["result"]["token"])["status"] == "done"
    monkeypatch.setattr(main, "_wib_today", lambda: "2026-12-04")
    info = api.c.get("/api/v1/pkhl/retention", headers=api.h(owner)).json()
    assert info["months"] == 6 and info["cutoff"] == "2026-06-04"
    assert info["due_now"]["documents"] == 2 and info["due_now"]["ktp_kept"] == 1   # KTP terbaru NIK2 dipertahankan
    with main.db() as conn:
        files_before = {r["stored_name"] for r in conn.execute("SELECT stored_name FROM pkhl_attachments")}
    # bukan Pemilik → ditolak
    _, ro = api.user(owner, "ro9", "relation_officer")
    assert api.c.post("/api/v1/pkhl/retention/run", headers=api.h(ro)).status_code == 403
    r = api.c.post("/api/v1/pkhl/retention/run", headers=api.h(owner))
    st = wait_job(api, owner, r.json()["job_id"])
    assert st["status"] == "done" and (st["stage_no"], st["stage_total"]) == (2, 2), st
    assert st["result"]["documents"] == 2 and st["result"]["bytes_freed"] > 0
    with main.db() as conn:
        e1, e2 = _emp(main, NIK1), _emp(main, NIK2)
        assert e1 is not None and e2 is not None                                     # Master Data tetap
        docs = conn.execute("SELECT work_date FROM pkhl_documents").fetchall()
        assert [d["work_date"] for d in docs] == ["2026-12-04"]
        ktp2 = conn.execute("SELECT * FROM pkhl_attachments WHERE employee_id=? AND kind='ktp'", (e2["id"],)).fetchall()
        assert len(ktp2) == 1 and ktp2[0]["pkhl_document_id"] == ""                  # KTP terbaru dilepas, tetap ada
        assert (main.PKHL_ATTACH_DIR / ktp2[0]["stored_name"]).is_file()
        ktp1 = conn.execute("SELECT work_date FROM pkhl_attachments WHERE employee_id=? AND kind='ktp'", (e1["id"],)).fetchall()
        assert [k["work_date"] for k in ktp1] == ["2026-12-04"]                     # KTP lama NIK1 terhapus (ada yang lebih baru)
        left = {r["stored_name"] for r in conn.execute("SELECT stored_name FROM pkhl_attachments")}
        assert conn.execute("SELECT COUNT(*) FROM audit_log WHERE action='pkhl_retention_purged'").fetchone()[0] == 1
    for gone in files_before - left:
        assert not (main.PKHL_ATTACH_DIR / gone).exists()
    lst = api.c.get(f"/api/v1/shelter/pkhl-documents?employee_id={e2['id']}", headers=api.h(owner)).json()
    assert lst["items"] == [] and [a["kind"] for a in lst["identity_attachments"]] == ["ktp"]
