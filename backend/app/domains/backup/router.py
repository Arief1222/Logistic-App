"""Endpoint HTTP domain backup. Logika ada di modul service domain ini."""
from __future__ import annotations

import gzip as _gzip
import re
import secrets
import shutil as _shutil
import zipfile as _zipfile
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import FileResponse
from starlette.concurrency import run_in_threadpool

from app.core import migrations as _migrations
from app.core.config import DATA_DIR, UPLOAD_DIR
from app.core.database import db
from app.domains.auth.service import ANY_USER_ENDPOINTS, OWNER_ONLY_ENDPOINTS, auth, principal_of, write_audit
from app.domains.backup.service import (
    BACKUP_COPY_DIR,
    BACKUP_DIR,
    BACKUP_HOUR,
    BACKUP_INCLUDE_FILES,
    BACKUP_KEEP_DAYS,
    BACKUP_TO_DRIVE,
    SCHEDULER_ENABLED,
    _backup_list,
    _meta_get,
    run_backup,
)

router = APIRouter()

@router.get("/api/v1/admin/backups", dependencies=[Depends(auth)])
def list_backups(request: Request = None):
    """Daftar cadangan database (akun kunci)."""
    with db() as conn:
        last = _meta_get(conn, "last_backup", None)
    return {"items": _backup_list(), "last": last, "keep_days": BACKUP_KEEP_DAYS, "hour": BACKUP_HOUR, "copy_dir": bool(BACKUP_COPY_DIR),
            "include_files": BACKUP_INCLUDE_FILES, "to_drive": BACKUP_TO_DRIVE, "scheduler": SCHEDULER_ENABLED}


@router.post("/api/v1/admin/backups", dependencies=[Depends(auth)])
async def create_backup_now(request: Request = None):
    """Buat cadangan sekarang (akun kunci)."""
    try:
        return await run_in_threadpool(run_backup, principal_of(request) or {}, "manual")
    except RuntimeError as exc:
        raise HTTPException(status_code=500, detail=str(exc))


@router.get("/api/v1/admin/backups/{name}", dependencies=[Depends(auth)])
def download_backup(name: str, request: Request = None):
    """Unduh satu file cadangan (akun kunci). Tercatat di Log Aktivitas."""
    if not re.fullmatch(r"shelter-\d{8}-\d{6}\.(db\.gz|zip)", name):
        raise HTTPException(status_code=404, detail="File cadangan tidak ditemukan.")
    path = BACKUP_DIR / name
    if not path.is_file():
        raise HTTPException(status_code=404, detail="File cadangan tidak ditemukan.")
    with db() as conn:
        write_audit(conn, principal_of(request) or {}, "database_backup_downloaded", {"name": name})
    return FileResponse(path, media_type="application/octet-stream", filename=name)

for _name, _rule in (("list_backups", None), ("create_backup_now", None), ("download_backup", None), ("run_digest_now", None)):
    OWNER_ONLY_ENDPOINTS.add(_name)
ANY_USER_ENDPOINTS.update({"my_digest_settings", "update_my_digest", "test_my_digest"})


# ===========================================================================
# V58 — Pulihkan cadangan dari dashboard (B14)
# ===========================================================================
@router.post("/api/v1/admin/backups/{name}/restore", dependencies=[Depends(auth)])
def restore_backup(name: str, payload: dict[str, Any], request: Request = None):
    """Timpa database dengan isi cadangan. Database saat ini dicadangkan dulu ('sebelum pemulihan').
    Wajib mengetik ulang nama file sebagai konfirmasi. File PDF kontrak di dalam .zip ikut dipulihkan bila ada."""
    actor = principal_of(request) or {}
    if not re.fullmatch(r"shelter-\d{8}-\d{6}\.(db\.gz|zip)", name or ""):
        raise HTTPException(status_code=400, detail="Nama file cadangan tidak valid.")
    if str(payload.get("confirm") or "").strip() != name:
        raise HTTPException(status_code=400, detail="Ketik ulang nama file cadangan untuk konfirmasi.")
    path = BACKUP_DIR / name
    if not path.is_file():
        raise HTTPException(status_code=404, detail="File cadangan tidak ditemukan.")
    from app.domains.backup import pg_backup
    tmp = BACKUP_DIR / f".restore-{secrets.token_hex(4)}.sqlite"
    files: list[tuple[str, bytes]] = []
    try:
        # V61: cadangan PostgreSQL (.zip berisi manifest.json) atau cadangan lama versi SQLite (.db.gz / .zip berisi shelter.db).
        kind = "sqlite"
        if name.endswith(".zip"):
            try:
                zf = _zipfile.ZipFile(path)
            except _zipfile.BadZipFile:
                raise HTTPException(status_code=400, detail="File cadangan rusak (bukan zip yang valid).")
            with zf as z:
                kind = pg_backup.kind_of(z)
                if not kind:
                    raise HTTPException(status_code=400, detail="File ini bukan cadangan database Monitoring Center.")
                if kind == "pg":
                    try:
                        pg_backup.validate(z)
                    except ValueError as exc:
                        raise HTTPException(status_code=400, detail=str(exc))
                    _shutil.copyfile(path, tmp)  # salinan: cadangan pengaman di bawah tidak boleh mengubah sumber
                else:
                    with z.open("shelter.db") as fi, open(tmp, "wb") as fo:
                        _shutil.copyfileobj(fi, fo)
                for info in z.infolist():
                    parts = Path(info.filename).parts
                    if len(parts) >= 3 and parts[0] == "uploads" and parts[1] in ("pkhl", "pkwt") and ".." not in parts and not info.is_dir():
                        files.append((info.filename, z.read(info)))
        else:
            with _gzip.open(path, "rb") as fi, open(tmp, "wb") as fo:
                _shutil.copyfileobj(fi, fo)
        if kind == "sqlite":
            try:
                import sqlite3 as _sqlite3
                chk = _sqlite3.connect(tmp)
                try:
                    good = chk.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
                    is_ours = bool(chk.execute("SELECT 1 FROM sqlite_master WHERE name='employees'").fetchone())
                finally:
                    chk.close()
            except Exception:
                good, is_ours = False, False
            if not good:
                raise HTTPException(status_code=400, detail="File cadangan rusak (pemeriksaan integritas gagal).")
            if not is_ours:
                raise HTTPException(status_code=400, detail="File ini bukan cadangan database Monitoring Center.")
        safety = run_backup(actor, reason="sebelum pemulihan " + name)
        with db() as conn:
            if kind == "pg":
                with _zipfile.ZipFile(tmp) as z:
                    pg_backup.restore(conn, z)
            else:
                pg_backup.import_sqlite(conn, tmp)
        for rel, data in files:
            target = (UPLOAD_DIR / Path(*Path(rel).parts[1:])).resolve()
            if UPLOAD_DIR.resolve() in target.parents:
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(data)
    finally:
        tmp.unlink(missing_ok=True)
    # Migrasi bernomor dijalankan lagi agar cadangan lama mengikuti struktur versi ini.
    _migrations.run_migrations(db, {"data_dir": DATA_DIR, "upload_dir": UPLOAD_DIR})
    with db() as conn:
        write_audit(conn, actor, "database_restored", {"from": name, "safety_backup": safety["name"], "files": len(files)})
    return {"ok": True, "restored": name, "safety_backup": safety["name"], "files": len(files),
            "note": "Semua pengguna perlu masuk ulang bila sesinya tidak ada di cadangan."}


OWNER_ONLY_ENDPOINTS.add("restore_backup")
