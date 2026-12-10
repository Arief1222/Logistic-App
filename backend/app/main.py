"""Monitoring Center — titik masuk aplikasi FastAPI.

Jalankan dari folder ``backend``::

    uvicorn app.main:app --reload

Struktur:
    app/core/      konfigurasi, koneksi database, migrasi, job, utilitas bersama
    app/domains/   satu folder per domain bisnis (service = logika, router = endpoint HTTP)
    app/tasks/     penjadwal latar belakang
    app/bootstrap.py  urutan persiapan saat server mulai (skema, migrasi, pembersihan)
"""
from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app import bootstrap
from app.core import dbcompat
from app.core.config import CORS_ORIGINS, ENABLE_API_DOCS, FRONTEND_DIST
from app.core.version import APP_VERSION
from app.frontend import mount_frontend


@asynccontextmanager
async def lifespan(_app: FastAPI):
    from app.tasks.scheduler import start_scheduler

    start_scheduler()
    yield


def create_app() -> FastAPI:
    # Kunci saat mulai agar beberapa proses server tidak membuat tabel/migrasi bersamaan (V61).
    lock = dbcompat.startup_lock()
    try:
        bootstrap.run_startup()
        from app.api.router import api_router
    finally:
        lock.release()

    application = FastAPI(
        title="Monitoring Center API",
        version=APP_VERSION,
        description="Backend Monitoring Center: Master Data karyawan, BPJS, PKWT, PKHL, Persetujuan, dan proyek Gateway/SCM.",
        # Dokumentasi API mati secara bawaan agar daftar endpoint tidak terbuka untuk umum (ENABLE_API_DOCS=true untuk pengembang).
        docs_url="/docs" if ENABLE_API_DOCS else None,
        redoc_url="/redoc" if ENABLE_API_DOCS else None,
        openapi_url="/openapi.json" if ENABLE_API_DOCS else None,
        lifespan=lifespan,
    )
    # CORS: extension Chrome (Absen WA) memanggil API dari service worker; frontend di domain lain lewat CORS_ORIGINS.
    application.add_middleware(
        CORSMiddleware,
        allow_origins=["https://web.whatsapp.com", "http://localhost", "http://127.0.0.1", *CORS_ORIGINS],
        allow_origin_regex=r"chrome-extension://[a-p]{32}",
        allow_credentials=False,
        allow_methods=["POST", "GET", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type", "X-Extension-Key", "X-Attendance-Type", "X-Source-Chat", "X-Source-Sender"],
    )
    from app.domains.projects.module_store import _nik_conflict_handler
    from app.domains.projects.store import NikConflict

    application.add_exception_handler(NikConflict, _nik_conflict_handler)
    application.include_router(api_router)
    if mount_frontend(application, FRONTEND_DIST):
        logging.getLogger("shelter").info("Frontend disajikan dari %s", FRONTEND_DIST)
    logging.getLogger("shelter").info("Monitoring Center API %s siap", APP_VERSION)
    return application


app = create_app()
