"""V58 — Dokumentasi Shelter dihapus permanen lewat migrasi bernomor."""
from conftest import pg_connect

from app.core import dbcompat


def ok(r, code=200):
    assert r.status_code == code, r.text
    return r.json()


def test_migration_drops_shelter_tables_and_files(tmp_path, monkeypatch):
    from conftest import Api, load_app
    # database lama dengan tabel Shelter + satu lampiran
    data = tmp_path / "data"; up = data / "uploads"; (up / "2026" ).mkdir(parents=True); (up / "pkhl").mkdir(parents=True)
    f = up / "2026" / "foto.jpg"; f.write_bytes(b"x"); keep = up / "pkhl" / "a.pdf"; keep.write_bytes(b"y")
    with pg_connect() as c:  # database lama (schema tes) berisi tabel Shelter
        c.execute("CREATE TABLE imports(id TEXT)"); c.execute("INSERT INTO imports VALUES('i1')")
        c.execute("CREATE TABLE attachments(id TEXT, storage_path TEXT)"); c.execute("INSERT INTO attachments VALUES('a1', ?)", (str(f),))
        c.execute("CREATE TABLE attendance(id TEXT)"); c.execute("CREATE TABLE document_extractions(id TEXT)")
        c.execute("CREATE TABLE app_meta(key TEXT PRIMARY KEY, value TEXT, updated_at TEXT)")
    monkeypatch.setenv("DATA_DIR", str(data))
    api = Api(*load_app(tmp_path, monkeypatch, DATA_DIR=str(data)))
    with pg_connect() as c:
        tables = dbcompat.tables(c)
    assert not {"imports", "attachments", "attendance", "document_extractions"} & tables
    assert not f.exists() and keep.exists()
    o = api.owner()
    m = ok(api.c.get("/api/v1/admin/migrations", headers=api.h(o)))
    assert m["items"][0]["name"] == "hapus_dokumentasi_shelter" and m["items"][0]["result"]["files_deleted"] == 1
    _, t = api.user(o, "staf", "personalia")
    assert api.c.get("/api/v1/admin/migrations", headers=api.h(t)).status_code == 403
