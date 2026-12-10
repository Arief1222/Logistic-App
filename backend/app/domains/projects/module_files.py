"""Berkas gambar absensi SCM yang disimpan di server."""
from __future__ import annotations

from pathlib import Path

from app.domains.projects.alerts import MODULE_FILES_DIR


# ---------- gambar absensi SCM (sudah terenkripsi di browser) ----------
def _mf_path(module: str, fid: str) -> Path:
    return MODULE_FILES_DIR / module / f"{fid}.json"
