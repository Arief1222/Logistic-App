"""V59 — sistem job: progres X/N, hak akses per pemilik, pembersihan job lama (tanpa FastAPI)."""
from __future__ import annotations

import sys
import time
from pathlib import Path

import pytest
from conftest import pg_connect  # noqa: E402

from app.core import (
    jobs,  # noqa: E402
    migrations,  # noqa: E402
)


@pytest.fixture()
def manager(tmp_path):
    connect = pg_connect

    with connect() as conn:
        migrations.m005_jobs(conn, {"data_dir": tmp_path})
    return jobs.JobManager(connect, tmp_path / "job_files")


ALICE = {"id": "u1", "username": "alice"}
BOB = {"id": "u2", "username": "bob"}
OWNER = {"id": "u9", "username": "pemilik", "is_owner": True}


def test_progress_stages_and_result(manager):
    seen = []

    def work(p):
        p.stage(1, 2, "Memeriksa isi ZIP", items=10, unit="folder")
        for _ in range(7):
            p.tick()
        p._flush(force=True)
        seen.append(manager.get(p.job_id, ALICE))
        p.tick(3)
        p.stage(2, 2, "Menyusun pratinjau")
        p.error("format NIK salah", row="1234")
        return {"summary": "Selesai 10/10 — 0 gagal"}

    jid = manager.start("test", ALICE, work, sync=True)
    mid = seen[0]
    assert (mid["stage_no"], mid["stage_total"], mid["stage_label"]) == (1, 2, "Memeriksa isi ZIP")
    assert (mid["done"], mid["total"], mid["unit"]) == (7, 10, "folder")
    assert mid["status"] == "running" and 0 < mid["percent"] < 100
    st = manager.get(jid, ALICE)
    assert st["status"] == "done" and st["percent"] == 100 and st["stage_no"] == 2
    assert st["message"] == "Selesai 10/10 — 0 gagal"
    assert st["errors"] == [{"row": "1234", "message": "format NIK salah"}]
    assert st["result"]["errors"] == 1


def test_only_owner_of_job_or_pemilik_can_see(manager):
    jid = manager.start("test", ALICE, lambda p: {"ok": 1}, sync=True)
    assert manager.get(jid, ALICE) is not None
    assert manager.get(jid, BOB) is None          # user lain tidak bisa melihat
    assert manager.get(jid, OWNER) is not None    # Pemilik boleh
    assert manager.get("0" * 32, ALICE) is None


def test_file_result_and_failure(manager):
    jid = manager.start("export", ALICE, lambda p: ({"rows": 3}, b"PK\x03\x04data", "ABSENSI.xlsx"), sync=True)
    path, name = manager.file(jid, ALICE)
    assert name == "ABSENSI.xlsx" and path.read_bytes().startswith(b"PK")
    assert manager.file(jid, BOB) is None

    def boom(p):
        p.stage(1, 1, "x", items=2)
        raise ValueError("rusak")

    fid = manager.start("export", ALICE, boom, sync=True)
    st = manager.get(fid, ALICE)
    assert st["status"] == "failed" and "rusak" in st["message"]


def test_background_thread_and_cleanup(manager):
    jid = manager.start("bg", ALICE, lambda p: {"ok": True})
    for _ in range(100):
        if manager.get(jid, ALICE)["status"] == "done":
            break
        time.sleep(0.02)
    assert manager.get(jid, ALICE)["status"] == "done"
    fj = manager.start("export", ALICE, lambda p: ({}, b"x", "a.xlsx"), sync=True)
    assert manager.cleanup(keep_hours=1) == 0          # masih baru
    assert manager.cleanup(keep_hours=-1) == 2         # dianggap lama → dihapus beserta file
    assert manager.get(jid, ALICE) is None and manager.file(fj, ALICE) is None


def test_interrupted_jobs_marked_failed(manager):
    jid = manager.create("zip", ALICE)
    assert manager.mark_interrupted() == 1
    st = manager.get(jid, ALICE)
    assert st["status"] == "failed" and "dimulai ulang" in st["message"]


# --- endpoint (memerlukan aplikasi lengkap) --------------------------------------------------------
def test_job_endpoints_owner_only(tmp_path, monkeypatch):
    from conftest import Api, load_app
    main, client = load_app(tmp_path, monkeypatch)
    api = Api(main, client)
    owner = api.owner()
    _, other = api.user(owner, "lain1", "personalia")
    me = client.get("/api/v1/auth/me", headers=api.h(owner)).json()
    actor = {"id": me.get("id") or me.get("user", {}).get("id"), "username": "boss"}
    jid = main.JOBS.start("uji", actor, lambda p: ({"summary": "Selesai 1/1"}, b"PKxx", "hasil.xlsx"), sync=True)
    r = client.get(f"/api/v1/jobs/{jid}", headers=api.h(owner))
    assert r.status_code == 200 and r.json()["status"] == "done" and r.json()["message"] == "Selesai 1/1"
    assert client.get(f"/api/v1/jobs/{jid}", headers=api.h(other)).status_code == 404
    f = client.get(f"/api/v1/jobs/{jid}/file", headers=api.h(owner))
    assert f.status_code == 200 and f.content == b"PKxx"
    assert client.get(f"/api/v1/jobs/{jid}/file", headers=api.h(other)).status_code == 404


# ------------------------------------------------------------------ 22/24 impor Excel lama sebagai job (X/N)
def test_impor_excel_lama_sebagai_job(tmp_path, monkeypatch):
    import time

    from conftest import Api, load_app, xlsx_bytes
    main, client = load_app(tmp_path, monkeypatch)
    api = Api(main, client)
    owner = api.owner(); h = api.h(owner); api.approvals_off(owner)
    api.employee(owner, nik="3578000000000001")

    def wait(jid):
        for _ in range(200):
            st = client.get(f"/api/v1/jobs/{jid}", headers=h).json()
            if st["status"] in ("done", "failed"):
                return st
            time.sleep(0.05)
        raise AssertionError("job tidak selesai")
    rows = [["NIK", "Link PDF PKWT", "Nomor PKWT", "Tanggal Mulai", "Tanggal Berakhir"],
            ["3578000000000001", "https://d/1", "A-1", "01/01/2026", "31/12/2026"], ["3578000000000002", "https://d/2", "", "", ""]]
    f = {"file": ("p.xlsx", xlsx_bytes("LOG_PKWT", rows), "application/octet-stream")}
    lama = client.post("/api/v1/pkwt/import", headers=h, files=f, data={"dry_run": "true"}).json()
    r = client.post("/api/v1/pkwt/import", headers=h, files=f, data={"dry_run": "true", "as_job": "true"})
    st = wait(r.json()["job_id"])
    assert st["status"] == "done" and (st["stage_no"], st["stage_total"]) == (2, 2) and (st["done"], st["total"]) == (2, 2)
    assert st["result"]["summary"] == lama["summary"]
    st = wait(client.post("/api/v1/pkwt/import", headers=h, files=f, data={"dry_run": "false", "as_job": "true"}).json()["job_id"])
    assert st["status"] == "done" and st["result"]["updated"] == 1
    kpj = {"file": ("u.xlsx", xlsx_bytes("data_upah", [["NIK", "KPJ"], ["3578000000000001", "12345678901"]]), "x")}
    st = wait(client.post("/api/v1/shelter/employees/import-bpjs-kpj", headers=h, files=kpj, data={"dry_run": "true", "as_job": "true"}).json()["job_id"])
    assert st["status"] == "done" and st["result"]["summary"]["new"] == 1 and "12345678901" not in str(st["result"])
    bad = {"file": ("u.xlsx", xlsx_bytes("data_upah", [["X"]]), "x")}
    st = wait(client.post("/api/v1/shelter/employees/import-bpjs-kpj", headers=h, files=bad, data={"dry_run": "true", "as_job": "true"}).json()["job_id"])
    assert st["status"] == "failed" and "NIK" in st["message"]
    st = wait(client.post("/api/v1/pkwt/autofill-dates", headers=h, json={"dry_run": True, "as_job": True}).json()["job_id"])
    assert st["status"] == "done" and st["stage_total"] == 2
