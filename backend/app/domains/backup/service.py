"""Cadangan database terjadwal dan unduhan cadangan."""
from __future__ import annotations

import json
import os
import shutil as _shutil
import zipfile as _zipfile
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from app.core import dbcompat as dbapi
from app.core.config import DATA_DIR, PKHL_DIR
from app.core.database import db, utc_now
from app.core.files import upload_to_drive
from app.core.version import APP_VERSION as APP_VERSION_TEXT
from app.domains.auth.service import _now, _wib_tz, write_audit
from app.domains.employees.records import PKWT_DIR

BACKUP_DIR = Path(os.getenv("BACKUP_DIR", str(DATA_DIR / "backups"))).resolve()
BACKUP_KEEP_DAYS = int(os.getenv("BACKUP_KEEP_DAYS", "14"))
BACKUP_HOUR = int(os.getenv("BACKUP_HOUR", "1"))            # jam WIB
BACKUP_COPY_DIR = os.getenv("BACKUP_COPY_DIR", "").strip()   # folder kedua (disk lain / folder sinkron cloud)
BACKUP_INCLUDE_FILES = os.getenv("BACKUP_INCLUDE_FILES", "false").strip().lower() == "true"
BACKUP_TO_DRIVE = os.getenv("BACKUP_TO_DRIVE", "false").strip().lower() == "true"
DIGEST_HOUR = int(os.getenv("DIGEST_HOUR", "7"))             # jam WIB
WA_CLOUD_TOKEN = os.getenv("WA_CLOUD_TOKEN", "").strip()
WA_PHONE_NUMBER_ID = os.getenv("WA_PHONE_NUMBER_ID", "").strip()
WA_TEMPLATE_NAME = os.getenv("WA_TEMPLATE_NAME", "ringkasan_harian").strip()
WA_TEMPLATE_LANG = os.getenv("WA_TEMPLATE_LANG", "id").strip()
WA_API_VERSION = os.getenv("WA_API_VERSION", "v21.0").strip()
SCHEDULER_ENABLED = os.getenv("SCHEDULER_ENABLED", "true").strip().lower() == "true"


def init_db_v57() -> None:
    with db() as conn:
        cols = {r["name"] for r in conn.execute("PRAGMA table_info(users)").fetchall()}
        for column, ddl in (("digest_email", "INTEGER NOT NULL DEFAULT 0"), ("digest_wa", "INTEGER NOT NULL DEFAULT 0"),
                            ("wa_number", "TEXT NOT NULL DEFAULT ''")):
            if column not in cols:
                conn.execute(f"ALTER TABLE users ADD COLUMN {column} {ddl}")


def _meta_get(conn: dbapi.Connection, key: str, default: Any = None) -> Any:
    r = conn.execute("SELECT value FROM app_meta WHERE key=?", (key,)).fetchone()
    if not r:
        return default
    try:
        return json.loads(r["value"])
    except (TypeError, ValueError):
        return r["value"]


def _meta_set(conn: dbapi.Connection, key: str, value: Any) -> None:
    conn.execute("INSERT INTO app_meta(key,value,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at",
                 (key, json.dumps(value), utc_now()))


def run_backup(actor: dict[str, Any] | None = None, reason: str = "terjadwal") -> dict[str, Any]:
    """V61: salin seluruh tabel PostgreSQL dalam satu snapshot konsisten (aman saat server berjalan) ke file .zip,
    periksa ulang isinya, simpan & bersihkan yang lama. Lihat pg_backup.py untuk formatnya."""
    import time as _time

    from app.domains.backup import pg_backup
    stamp = datetime.now(_wib_tz()).strftime("%Y%m%d-%H%M%S")
    while (BACKUP_DIR / f"shelter-{stamp}.zip").exists():  # jangan menimpa cadangan lain di detik yang sama
        _time.sleep(0.25)
        stamp = datetime.now(_wib_tz()).strftime("%Y%m%d-%H%M%S")
    name = f"shelter-{stamp}.zip"
    tmp = BACKUP_DIR / f".tmp-{stamp}.zip"
    try:
        with _zipfile.ZipFile(tmp, "w", _zipfile.ZIP_DEFLATED) as z:
            with db() as conn:
                manifest = pg_backup.dump(conn, z, APP_VERSION_TEXT)
            if BACKUP_INCLUDE_FILES:
                for folder in (PKHL_DIR, PKWT_DIR):
                    for f in folder.rglob("*"):
                        if f.is_file():
                            z.write(f, f"uploads/{folder.name}/{f.relative_to(folder)}")
        with _zipfile.ZipFile(tmp) as z:
            ok = z.testzip() is None and pg_backup.validate(z)["tables"].keys() == manifest["tables"].keys()
    except Exception:
        tmp.unlink(missing_ok=True)
        raise
    if not ok:
        tmp.unlink(missing_ok=True)
        raise RuntimeError("Cadangan gagal: pemeriksaan isi file cadangan tidak lolos.")
    tmp.replace(BACKUP_DIR / name)
    path = BACKUP_DIR / name
    result: dict[str, Any] = {"name": name, "size_bytes": path.stat().st_size, "at": utc_now(), "reason": reason, "copies": []}
    if BACKUP_COPY_DIR:
        try:
            Path(BACKUP_COPY_DIR).mkdir(parents=True, exist_ok=True)
            _shutil.copy2(path, Path(BACKUP_COPY_DIR) / name)
            result["copies"].append("folder kedua")
        except Exception as exc:
            result["copy_error"] = f"Salinan ke BACKUP_COPY_DIR gagal: {exc}"
    if BACKUP_TO_DRIVE:
        try:
            if upload_to_drive(path, name, "application/octet-stream"):
                result["copies"].append("Google Drive")
        except Exception as exc:
            result["drive_error"] = str(exc)[:200]
    cutoff = _now() - timedelta(days=BACKUP_KEEP_DAYS)
    removed = 0
    for f in BACKUP_DIR.glob("shelter-*"):
        if datetime.fromtimestamp(f.stat().st_mtime, timezone.utc) < cutoff:
            f.unlink(missing_ok=True); removed += 1
    result["removed_old"] = removed
    with db() as conn:
        _meta_set(conn, "last_backup", result)
        write_audit(conn, actor or {"username": "sistem"}, "database_backup", {k: result.get(k) for k in ("name", "size_bytes", "reason", "copies", "copy_error", "drive_error")})
    return result


def _backup_list() -> list[dict[str, Any]]:
    return [{"name": f.name, "size_bytes": f.stat().st_size,
             "at": datetime.fromtimestamp(f.stat().st_mtime, timezone.utc).isoformat()}
            for f in sorted(BACKUP_DIR.glob("shelter-*"), key=lambda x: x.stat().st_mtime, reverse=True)]
