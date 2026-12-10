"""Fixture bersama uji API V54. Setiap tes memakai schema PostgreSQL & folder data sementara sendiri.

V61: butuh server PostgreSQL. Atur TEST_DATABASE_URL (bawaan: postgresql://postgres@localhost:5432/shelter_test).
Setiap tes membuat schema acak (mis. t_1a2b3c4d) yang dihapus setelah tes selesai.

Jalankan dari folder backend:   python -m pytest -q
"""
from __future__ import annotations

import importlib
import io
import os
import re
import secrets
import sys
from pathlib import Path

import pytest

BACKEND = Path(__file__).resolve().parents[1]
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

TEST_DATABASE_URL = os.getenv("TEST_DATABASE_URL", "postgresql://postgres@localhost:5432/shelter_test")


@pytest.fixture(autouse=True)
def pg_schema(monkeypatch):
    """Schema PostgreSQL baru untuk setiap tes."""
    import psycopg

    from app.core import dbcompat

    schema = "t_" + secrets.token_hex(5)
    monkeypatch.setenv("DATABASE_URL", TEST_DATABASE_URL)
    monkeypatch.setenv("DB_SCHEMA", schema)
    monkeypatch.setenv("DB_POOL_MAX", "8")
    yield schema
    while _OPEN:
        try:
            _OPEN.pop().close()
        except Exception:
            pass
    dbcompat.close_pools()
    with psycopg.connect(TEST_DATABASE_URL, autocommit=True) as pg:
        pg.execute("SET lock_timeout = '30s'")
        pg.execute(f'DROP SCHEMA IF EXISTS "{schema}" CASCADE')


_OPEN: list = []


def pg_connect():
    """Koneksi ke schema tes aktif (pengganti sqlite3.connect(path) di tes lama). Ditutup otomatis setelah tes."""
    from app.core import dbcompat
    conn = dbcompat.connect()
    _OPEN.append(conn)
    return conn

SERVICE_TOKEN = "uji-token-extension-0123456789"
PASSWORD = "Rahasia123"


PURE_MODULES = {
    "app.core.dbcompat",
    "app.core.jobs",
    "app.core.migrations",
    "app.core.xlsx",
    "app.domains.absen_wa.matching",
    "app.domains.absen_wa.store",
    "app.domains.absensi_ocr.engine",
    "app.domains.absensi_ocr.store",
    "app.domains.backup.pg_backup",
    "app.domains.contracts.templates",
    "app.domains.documents.contract_reader",
    "app.domains.export_templates.presets",
    "app.domains.export_templates.render",
    "app.domains.export_templates.schema",
    "app.domains.export_templates.scm_export",
    "app.domains.gateway.daily_parser",
    "app.domains.gateway.memo_reader",
    "app.domains.pkhl.zip_reader",
    "app.domains.projects.store",
}


class AppFacade:
    """Akses nama di modul-modul ``app.*`` lewat satu objek (``main.db``, ``main.JOBS`` …) untuk uji.

    Mengganti nilai (mis. ``monkeypatch.setattr(main, "_wib_today", ...)``) berlaku di semua modul yang
    memakai objek yang sama, sehingga uji tidak perlu tahu modul mana yang mengimpornya.
    """

    def __init__(self, app_main):
        object.__setattr__(self, "_main", app_main)

    @staticmethod
    def _modules():
        return [m for n, m in list(sys.modules.items()) if (n == "app" or n.startswith("app.")) and m is not None]

    def __getattr__(self, name):
        if name == "app":
            return self._main.app
        for mod in self._modules():
            if name in vars(mod):
                return vars(mod)[name]
        raise AttributeError(name)

    def __setattr__(self, name, value):
        current = getattr(self, name)
        for mod in self._modules():
            if vars(mod).get(name, object()) is current:
                setattr(mod, name, value)


def load_app(tmp_path: Path, monkeypatch: pytest.MonkeyPatch, **env: str):
    monkeypatch.setenv("DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("API_TOKEN", SERVICE_TOKEN)  # V58: tidak dipakai lagi (tetap diset untuk memastikan token lama ditolak)
    monkeypatch.setenv("OWNER_SETUP_CODE", "")
    monkeypatch.setenv("ENABLE_API_DOCS", "false")
    monkeypatch.setenv("SCHEDULER_ENABLED", "false")
    monkeypatch.setenv("BACKUP_DIR", str(tmp_path / "backups"))
    monkeypatch.setenv("FRONTEND_DIST", str(tmp_path / "tanpa-frontend"))  # uji API saja: "/" tetap info JSON
    for k, v in env.items():
        monkeypatch.setenv(k, v)
    # Muat ulang modul aplikasi agar konfigurasi dari environment dibaca ulang. Modul pustaka murni
    # (tanpa konfigurasi saat impor) tetap dipakai agar kelas pengecualiannya sama dengan yang diimpor uji.
    for name in [n for n in sys.modules if (n == "app" or n.startswith("app.")) and n not in PURE_MODULES]:
        sys.modules.pop(name, None)
    app_main = importlib.import_module("app.main")
    from fastapi.testclient import TestClient
    return AppFacade(app_main), TestClient(app_main.app)


class Api:
    """Pembantu kecil: login, buat akun lewat tautan aktivasi, header Authorization."""

    def __init__(self, main, client):
        self.main, self.c = main, client

    def h(self, token: str) -> dict[str, str]:
        return {"Authorization": f"Bearer {token}"}

    def login(self, username: str, password: str = PASSWORD, otp: str | None = None) -> str:
        body = {"username": username, "password": password}
        if otp:
            body["otp"] = otp
        r = self.c.post("/api/v1/auth/login", json=body)
        assert r.status_code == 200, r.text
        return r.json()["token"]

    def owner(self, username: str = "boss") -> str:
        r = self.c.post("/api/v1/auth/register", json={"username": username, "display_name": "Pemilik", "password": PASSWORD})
        assert r.status_code == 200, r.text
        return self.login(username)

    def user(self, owner_token: str, username: str, role: str, **extra) -> tuple[str, str]:
        r = self.c.post("/api/v1/auth/users", headers=self.h(owner_token),
                        json={"username": username, "display_name": username.title(), "role": role, **extra})
        assert r.status_code == 200, r.text
        token = re.search(r"#activate=(.+)$", r.json()["activation_url"]).group(1)
        r2 = self.c.post("/api/v1/auth/activate", json={"token": token, "new_password": PASSWORD})
        assert r2.status_code == 200, r2.text
        return r.json()["user"]["id"], self.login(username)

    def employee(self, token: str, **fields) -> str:
        body = {"employee_name": "Budi", "employment_type": "Reguler", **fields}
        r = self.c.post("/api/v1/shelter/employees", headers=self.h(token), json=body)
        assert r.status_code == 200, r.text
        return r.json()["id"]

    def audit(self, token: str, **params) -> list[dict]:
        r = self.c.get("/api/v1/auth/audit", headers=self.h(token), params={"limit": 500, **params})
        assert r.status_code == 200, r.text
        return r.json()["items"]

    def set_matrix(self, token: str, role: str, **levels):
        m = self.c.get("/api/v1/auth/role-access", headers=self.h(token)).json()["matrix"]
        m[role].update(levels)
        r = self.c.put("/api/v1/auth/role-access", headers=self.h(token), json={"matrix": m})
        assert r.status_code in (200, 202), r.text
        return r

    def approvals_off(self, token: str):
        r = self.c.put("/api/v1/approvals/settings", headers=self.h(token),
                       json={"settings": {k: False for k in self.main.CHANGE_KIND_LABELS}})
        assert r.status_code == 200, r.text


def xlsx_bytes(sheet: str, rows: list[list]) -> bytes:
    from openpyxl import Workbook
    wb = Workbook(); ws = wb.active; ws.title = sheet
    for row in rows:
        ws.append(row)
    buf = io.BytesIO(); wb.save(buf)
    return buf.getvalue()


@pytest.fixture()
def api(tmp_path, monkeypatch):
    main, client = load_app(tmp_path, monkeypatch)
    return Api(main, client)
