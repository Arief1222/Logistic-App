"""Konfigurasi aplikasi dari environment (.env): folder data, batas unggah, kunci AI, Google Drive."""
from __future__ import annotations

import os
from pathlib import Path

from dotenv import load_dotenv

load_dotenv()

APP_DIR = Path(__file__).resolve().parents[2]  # folder backend/ (berkas ini: backend/app/core/config.py)
DATA_DIR = Path(os.getenv("DATA_DIR", APP_DIR / "data")).resolve()
UPLOAD_DIR = DATA_DIR / "uploads"
PKHL_DIR = UPLOAD_DIR / "pkhl"
DB_PATH = DATA_DIR / "shelter.db"  # V61: hanya untuk memindahkan data lama (SQLite) ke PostgreSQL
MAX_FILE_MB = int(os.getenv("MAX_FILE_MB", "20"))
MAX_FILE_BYTES = MAX_FILE_MB * 1024 * 1024
OPENAI_API_KEY = os.getenv("OPENAI_API_KEY", "").strip()
OPENAI_VISION_MODEL = os.getenv("OPENAI_VISION_MODEL", "gpt-4o-mini").strip()
CLAUDE_API_KEY = os.getenv("CLAUDE_API_KEY", "").strip()
CLAUDE_MODEL = os.getenv("CLAUDE_MODEL", "claude-sonnet-5-5").strip()
CLAUDE_API_VERSION = os.getenv("CLAUDE_API_VERSION", "2023-06-01").strip()
GOOGLE_DRIVE_ENABLED = os.getenv("GOOGLE_DRIVE_ENABLED", "false").lower() == "true"
GOOGLE_DRIVE_FOLDER_ID = os.getenv("GOOGLE_DRIVE_FOLDER_ID", "").strip()
GOOGLE_CREDENTIALS = os.getenv("GOOGLE_APPLICATION_CREDENTIALS", "").strip()

# V54: dokumentasi API (/docs, /redoc, /openapi.json) MATI secara bawaan agar daftar endpoint tidak terbuka untuk umum.
# Aktifkan sementara hanya di komputer pengembang dengan ENABLE_API_DOCS=true.
ENABLE_API_DOCS = os.getenv("ENABLE_API_DOCS", "false").lower() == "true"

# Origin frontend tambahan yang boleh memanggil API (dipisah koma). Kosong = hanya origin yang sama:
# frontend & API di balik satu domain (reverse proxy), atau proxy Vite saat pengembangan.
# Hasil build frontend React (npm run build). Bila ada, backend juga menyajikannya (mode satu proses, mis. Windows).
FRONTEND_DIST = Path(os.getenv("FRONTEND_DIST", APP_DIR.parent / "frontend" / "dist")).resolve()
CORS_ORIGINS = [o.strip().rstrip("/") for o in os.getenv("CORS_ORIGINS", "").split(",") if o.strip()]
