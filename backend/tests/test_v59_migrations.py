"""V59/V60 — migrasi 004–008 (berdiri sendiri, tidak memerlukan FastAPI)."""
from __future__ import annotations

import sys
from pathlib import Path

from conftest import pg_connect  # noqa: E402

from app.core import (
    dbcompat,  # noqa: E402
    migrations,  # noqa: E402
)


def _base_db() -> None:
    with pg_connect() as conn:
        conn.execute("CREATE TABLE app_meta(key TEXT PRIMARY KEY, value TEXT, updated_at TEXT)")
        conn.execute("CREATE TABLE employees(id TEXT PRIMARY KEY, employee_name TEXT NOT NULL, nik TEXT NOT NULL DEFAULT '')")
        conn.execute("""CREATE TABLE pkhl_documents(id TEXT PRIMARY KEY, employee_id TEXT NOT NULL, valid_from TEXT NOT NULL DEFAULT '',
            valid_until TEXT NOT NULL DEFAULT '')""")
        conn.execute("INSERT INTO pkhl_documents VALUES('a','e1','2026-12-04','2026-12-04')")
        conn.execute("INSERT INTO pkhl_documents VALUES('b','e1','2026-01-01','2026-06-30')")
        # migrasi 1–3 dianggap sudah berjalan (instalasi V58)
        conn.execute("""CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL,
            applied_at TEXT NOT NULL, result_json TEXT NOT NULL DEFAULT '{}')""")
        for v in (1, 2, 3):
            conn.execute("INSERT INTO schema_migrations VALUES(?,?,?,?)", (v, f"m{v}", "x", "{}"))


def test_v59_migrations_apply_once(tmp_path):
    _base_db()
    ctx = {"data_dir": tmp_path / "data", "upload_dir": tmp_path / "uploads"}

    connect = pg_connect

    applied = migrations.run_migrations(connect, ctx)
    assert [a["version"] for a in applied] == [4, 5, 6, 7, 8, 9, 10, 11]
    assert applied[0]["result"]["work_date_backfilled"] == 1
    with connect() as conn:
        tables = dbcompat.tables(conn)
        assert {"pkhl_attachments", "jobs", "export_templates", "export_template_versions", "name_aliases",
                "absen_ocr_images", "absen_ocr_aliases"} <= tables
        assert {"gender", "place_of_birth"} <= {r[1] for r in conn.execute("PRAGMA table_info(employees)")}
        wd = dict(conn.execute("SELECT id, work_date FROM pkhl_documents").fetchall())
        assert wd == {"a": "2026-12-04", "b": ""}
    assert (ctx["upload_dir"] / "pkhl" / "lampiran").is_dir()
    assert (ctx["data_dir"] / "pkhl_staging").is_dir()
    # dijalankan ulang (start berikutnya) tidak melakukan apa-apa
    assert migrations.run_migrations(connect, ctx) == []
