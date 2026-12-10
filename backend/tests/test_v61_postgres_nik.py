"""V61 — PostgreSQL + aturan 1 NIK = 1 site + 1 jenis kerja (Reguler/PHL/Kernet)."""
from __future__ import annotations

import sqlite3
import zipfile
from datetime import date

from app.domains.backup import pg_backup
from app.domains.projects import store as project_store

NIK_A = "3578000000000001"
NIK_B = "3578000000000002"
NIK_C = "3578000000000003"
MON = date.today().isoformat()[:7]


def ok(r, code=200):
    assert r.status_code == code, r.text
    return r.json()


def gw_put(api, h, doc, data):
    return api.c.put(f"/api/v1/shelter/module-store/absensi/{doc}", headers=h, json={"data": data})


def member(nik, nama, tipe="R"):
    return {"nik": nik, "nama": nama, "hp": "", "tipe": tipe, "doj": "", "catatan": ""}


# ---------------------------------------------------------------------------- Master Data
def test_master_data_one_nik_one_employee(api):
    o = api.owner(); h = api.h(o)
    api.employee(o, employee_name="Andi", nik=NIK_A, site_name="GW SEA")
    r = api.c.post("/api/v1/shelter/employees", headers=h, json={"employee_name": "Andi Lain", "nik": NIK_A, "site_name": "GW SUB"})
    assert r.status_code == 409 and "sudah terdaftar" in r.json()["detail"]
    with api.main.db() as conn:
        idx = conn.execute("SELECT indexdef FROM pg_indexes WHERE schemaname=current_schema() AND indexname='idx_employees_nik_unique'").fetchone()
        assert idx and "UNIQUE" in idx[0]


# ---------------------------------------------------------------------------- GW
def test_gw_rejects_nik_registered_at_other_site(api):
    o = api.owner(); h = api.h(o)
    api.employee(o, employee_name="Andi", nik=NIK_A, site_name="GW SEA")
    # prefix "sub_" = GW SUB, sedangkan Master Data menyatakan GW SEA → ditolak (422, bukan 409)
    r = gw_put(api, h, "sub_master--all", {"n": 1, "list": [member(NIK_A, "ANDI")]})
    assert r.status_code == 422, r.text
    body = r.json()
    assert body["code"] == "nik_conflict" and body["conflicts"][0]["nik"] == NIK_A and "GW SEA" in body["detail"]
    # transaksi dibatalkan: tidak ada baris tersimpan
    with api.main.db() as conn:
        assert conn.execute("SELECT COUNT(*) FROM proj_members WHERE space='sub_'").fetchone()[0] == 0
    # site yang benar (prefix "" = GW SEA) → tersimpan
    ok(gw_put(api, h, "master--all", {"n": 1, "list": [member(NIK_A, "ANDI")]}))
    # setelah Master Data dipindah ke GW SUB, proyek GW SUB menerima NIK tsb (pindah site lewat Master Data)
    emp = ok(api.c.get("/api/v1/shelter/employees", headers=h, params={"q": "Andi"}))["items"][0]
    ok(api.c.patch(f"/api/v1/shelter/employees/{emp['id']}", headers=h, json={"site_name": "GW SUB"}))
    ok(gw_put(api, h, "sub_master--all", {"n": 1, "list": [member(NIK_A, "ANDI")]}))


def test_gw_nik_without_master_site_used_by_other_site_project(api):
    o = api.owner(); h = api.h(o)
    ok(gw_put(api, h, "master--all", {"n": 1, "list": [member(NIK_B, "BUDI", "P")]}))          # GW SEA
    r = gw_put(api, h, "sub_master--all", {"n": 1, "list": [member(NIK_B, "BUDI", "P")]})      # GW SUB
    assert r.status_code == 422 and "GW SEA" in r.json()["detail"]
    # proyek lain di site yang sama (GW SUB PAGI vs MALAM) boleh
    ok(gw_put(api, h, "sub_pagi_master--all", {"n": 1, "list": [member(NIK_C, "CICI", "P")]}))
    ok(gw_put(api, h, "sub_master--all", {"n": 1, "list": [member(NIK_C, "CICI", "P")]}))


def test_gw_one_type_per_project_except_promotion(api):
    o = api.owner(); h = api.h(o)
    # naik PHL → Reguler: dua baris NIK sama (PHL & Reguler) boleh
    ok(gw_put(api, h, "master--all", {"n": 1, "list": [member(NIK_A, "ANDI", "P"), member(NIK_A, "ANDI", "R")]}))
    # Kernet + Reguler untuk NIK yang sama → ditolak
    r = gw_put(api, h, "master--all", {"n": 1, "list": [member(NIK_B, "BUDI", "K"), member(NIK_B, "BUDI", "R")]})
    assert r.status_code == 422 and "jenis kerja" in r.json()["detail"]
    # NIK sudah ada sebagai PHL; menambah jenis Kernet di potongan master lain (~1) juga ditolak
    ok(gw_put(api, h, "master--all", {"n": 2, "list": [member(NIK_C, "CICI", "P")]}))
    r = gw_put(api, h, "master--all~1", {"list": [member(NIK_C, "CICI", "K")]})
    assert r.status_code == 422


def test_gw_existing_violations_do_not_block_normal_saves(api):
    """Data lama yang sudah terlanjur melanggar tidak menghalangi penyimpanan biasa; hanya NIK baru yang diperiksa."""
    o = api.owner(); h = api.h(o)
    with api.main.db() as conn:  # data lama: NIK_A di GW SEA dan GW SUB (tanpa pemeriksaan, seperti sebelum V61)
        project_store.gw_decompose(conn, "master--all", {"n": 1, "list": [member(NIK_A, "ANDI")]})
        project_store.gw_decompose(conn, "sub_master--all", {"n": 1, "list": [member(NIK_A, "ANDI")]})
        conn.execute("UPDATE module_store SET payload_json=payload_json WHERE 1=0")
    ok(gw_put(api, h, "sub_master--all", {"n": 1, "list": [member(NIK_A, "ANDI"), member(NIK_C, "CICI", "P")]}))
    with api.main.db() as conn:
        rep = project_store.nik_rule_report(conn)
    assert [x["nik"] for x in rep["multi_site"]] == [NIK_A]


# ---------------------------------------------------------------------------- SCM
def test_scm_rejects_nik_from_other_site(api):
    o = api.owner(); h = api.h(o)
    api.employee(o, employee_name="Siti", nik=NIK_A, site_name="BYD")
    st = {"ver": 7, "ps": {"p1": {"name": "Leno", "key": "Leno", "start": f"{MON}-01", "end": f"{MON}-28",
                                  "emps": [{"n": "Siti", "nik": NIK_A, "div": "PHL", "a": {}}]}}}
    r = api.c.put("/api/v1/projects/scm/state", headers=h, json={"state": st})
    assert r.status_code == 422 and r.json()["code"] == "nik_conflict" and "BYD" in r.json()["detail"]
    st["ps"]["p1"]["name"] = st["ps"]["p1"]["key"] = "BYD"
    ok(api.c.put("/api/v1/projects/scm/state", headers=h, json={"state": st}))


# ---------------------------------------------------------------------------- impor harian (fungsi)
def test_check_additive_counts_stored_types(api):
    with api.main.db() as conn:
        project_store.gw_decompose(conn, "master--all", {"n": 1, "list": [member(NIK_A, "ANDI", "P")]})
        assert project_store.check_nik_rules(conn, "absensi", "", "GW SEA", [(NIK_A, "ANDI", "Reguler")], additive=True) == []
        bad = project_store.check_nik_rules(conn, "absensi", "", "GW SEA", [(NIK_A, "ANDI", "Kernet")], additive=True)
        assert bad and bad[0]["kind"] == "jenis"


# ---------------------------------------------------------------------------- cadangan & pulihkan
def test_backup_restore_roundtrip(api):
    o = api.owner(); h = api.h(o)
    a = api.employee(o, employee_name="Andi", nik=NIK_A, site_name="GW SEA")
    ok(gw_put(api, h, "master--all", {"n": 1, "list": [member(NIK_A, "ANDI")]}))
    b = ok(api.c.post("/api/v1/admin/backups", headers=h))
    api.employee(o, employee_name="Budi", nik=NIK_B)
    ok(api.c.post("/api/v1/admin/backups/" + b["name"] + "/restore", headers=h, json={"confirm": b["name"]}))
    h = api.h(api.login("boss"))
    names = {e["employee_name"] for e in ok(api.c.get("/api/v1/shelter/employees", headers=h))["items"]}
    assert names == {"Andi"}
    with api.main.db() as conn:
        assert conn.execute("SELECT nik FROM employees WHERE id=?", (a,)).fetchone()[0] == NIK_A
    mst = ok(api.c.get("/api/v1/shelter/module-store/absensi/master--all", headers=h))["data"]
    assert [m["nik"] for m in mst["list"]] == [NIK_A]
    # sequence log aktivitas lanjut (tidak bentrok id) dan rantai hash tetap valid
    assert ok(api.c.get("/api/v1/auth/audit/verify", headers=h))["ok"]


# ---------------------------------------------------------------------------- data lama SQLite
def _legacy_sqlite(path):
    c = sqlite3.connect(path)
    c.execute("""CREATE TABLE employees (id TEXT PRIMARY KEY, employee_name TEXT NOT NULL, company_name TEXT NOT NULL DEFAULT '',
        normalized_name TEXT NOT NULL, normalized_company TEXT NOT NULL DEFAULT '', is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, nik TEXT NOT NULL DEFAULT '', site_name TEXT NOT NULL DEFAULT '',
        employment_type TEXT NOT NULL DEFAULT 'Belum ditentukan')""")
    rows = [("e1", "Andi", "andi", NIK_A, "GW SEA", "Reguler"), ("e2", "Andi Dobel", "andi dobel", NIK_A, "GW SUB", "PHL"),
            ("e3", "Cici", "cici", NIK_C, "BYD", "PHL")]
    for i, n, nn, nik, site, t in rows:
        c.execute("INSERT INTO employees(id,employee_name,normalized_name,created_at,updated_at,nik,site_name,employment_type) VALUES(?,?,?,?,?,?,?,?)",
                  (i, n, nn, "2026-01-01", "2026-01-01", nik, site, t))
    c.execute("CREATE TABLE pkhl_documents (id TEXT PRIMARY KEY, employee_id TEXT NOT NULL, original_name TEXT NOT NULL, stored_name TEXT NOT NULL,"
              " size_bytes INTEGER NOT NULL, sha256 TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)")
    c.execute("INSERT INTO pkhl_documents VALUES('d1','hilang','a.pdf','x.pdf','12','h','2026','2026')")  # yatim + angka sebagai teks
    c.execute("CREATE TABLE app_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL)")
    c.execute("INSERT INTO app_meta VALUES('x','1','2026')")
    c.commit(); c.close()


def test_import_sqlite_reports_duplicates_and_orphans(api, tmp_path):
    p = tmp_path / "lama.db"
    _legacy_sqlite(p)
    with api.main.db() as conn:
        rep = pg_backup.import_sqlite(conn, p)
    assert rep["tables"]["employees"] == 3 and rep["nik_unique"] is False
    assert rep["nik_duplicates"][0]["nik"] == NIK_A and rep["nik_duplicates"][0]["count"] == 2
    assert rep["orphans"] and rep["orphans"][0]["table"] == "pkhl_documents" and rep["orphans"][0]["rows"] == 1
    with api.main.db() as conn:
        assert conn.execute("SELECT value FROM app_meta WHERE key='nik_unique_pending'").fetchone()[0] == "1"
        assert conn.execute("SELECT size_bytes FROM pkhl_documents").fetchone()[0] == 12
        # kunci tamu tetap memeriksa data BARU walau data lama berisi baris yatim
        try:
            conn.execute("INSERT INTO pkhl_documents(id,employee_id,original_name,stored_name,size_bytes,sha256,created_at,updated_at)"
                         " VALUES('d2','tidakada','b','y.pdf',1,'h','x','x')")
            conn.commit()
            raise AssertionError("kunci tamu tidak aktif")
        except api.main.dbapi.IntegrityError:
            conn.rollback()
    # setelah NIK ganda digabung, indeks unik terpasang otomatis
    o = api.owner(); h = api.h(o)
    ok(api.c.post("/api/v1/shelter/employees/merge", headers=h, json={"keep_id": "e1", "merge_id": "e2"}))
    with api.main.db() as conn:
        assert conn.execute("SELECT 1 FROM app_meta WHERE key='nik_unique_pending'").fetchone() is None


def test_restore_legacy_sqlite_backup_zip(api, tmp_path):
    o = api.owner(); h = api.h(o)
    p = tmp_path / "lama.db"
    _legacy_sqlite(p)
    name = "shelter-20261201-070000.zip"
    with zipfile.ZipFile(api.main.BACKUP_DIR / name, "w") as z:
        z.write(p, "shelter.db")
    r = ok(api.c.post(f"/api/v1/admin/backups/{name}/restore", headers=h, json={"confirm": name}))
    assert r["ok"]
    with api.main.db() as conn:
        assert conn.execute("SELECT COUNT(*) FROM employees").fetchone()[0] == 3
