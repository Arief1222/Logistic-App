"""Menyajikan hasil build frontend React dari backend (opsional).

Dipakai bila frontend dan API dijalankan dalam satu proses (mis. di Windows tanpa reverse proxy).
Di Docker, Caddy menyajikan frontend langsung dan meneruskan ``/api`` ke backend.
"""
from __future__ import annotations

from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse

# Skrip dari berkas sendiri saja (tanpa skrip inline/eval) sehingga CSP bisa ketat.
CSP = ("default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; "
       "connect-src 'self'; frame-src 'self' blob: about:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'")
HTML_HEADERS = {"Cache-Control": "no-store, max-age=0", "Content-Security-Policy": CSP, "X-Frame-Options": "DENY",
                "Referrer-Policy": "same-origin", "X-Content-Type-Options": "nosniff"}
# Berkas ber-hash (assets/) boleh disimpan lama di cache browser; berkas lain selalu diambil ulang.
IMMUTABLE = {"Cache-Control": "public, max-age=31536000, immutable"}
NO_CACHE = {"Cache-Control": "no-cache"}


def mount_frontend(app: FastAPI, dist: Path) -> bool:
    index = dist / "index.html"
    if not index.is_file():
        return False
    # Halaman info JSON di "/" digantikan aplikasi React.
    app.router.routes = [r for r in app.router.routes if getattr(r, "path", None) != "/"]

    @app.get("/{full_path:path}", include_in_schema=False)
    def spa(full_path: str):
        if full_path.startswith(("api/", "health")):
            raise HTTPException(status_code=404, detail="Tidak ditemukan.")
        if full_path:
            target = (dist / full_path).resolve()
            if dist in target.parents and target.is_file():
                if target.suffix == ".html":
                    return FileResponse(target, headers=HTML_HEADERS)
                return FileResponse(target, headers=IMMUTABLE if full_path.startswith("assets/") else NO_CACHE)
        # Rute aplikasi (mis. /employees, /projects/gateway) → index.html, React Router yang menentukan halaman.
        return FileResponse(index, media_type="text/html", headers=HTML_HEADERS)

    return True
