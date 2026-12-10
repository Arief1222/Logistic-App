"""Job latar belakang dan progres X/N."""
from __future__ import annotations

import json
import logging
import re
from datetime import datetime, timezone
from typing import Any, Callable

from fastapi.responses import Response

from app.core import jobs as _jobs
from app.core.config import DATA_DIR
from app.core.database import db, utc_now
from app.domains.backup.service import _meta_get, _meta_set

JOBS = _jobs.JobManager(db, DATA_DIR / "job_files")


def start_job(kind: str, actor: dict[str, Any] | None, work: Any) -> dict[str, Any]:
    """Mulai job dan kembalikan ``{job_id}`` untuk dibalas oleh endpoint POST."""
    return {"ok": True, "job_id": JOBS.start(kind, actor, work)}


def start_file_job(kind: str, actor: dict[str, Any] | None, label: str, build: Callable[[], Any]) -> dict[str, Any]:
    """Jalankan fungsi yang membalas berkas (``Response`` dengan Content-Disposition) sebagai job latar belakang.

    Hasilnya diunduh lewat ``GET /api/v1/jobs/{id}/file``, sehingga pengguna tidak perlu menunggu di halaman.
    Balasan JSON (mis. menunggu persetujuan) disimpan sebagai hasil job.
    """
    def work(p: Any) -> Any:
        p.stage(1, 1, label)
        resp = build()
        if isinstance(resp, Response):
            m = re.search(r'filename="?([^";]+)"?', resp.headers.get("content-disposition", ""))
            if m:
                name = m.group(1)
                return {"summary": f"Berkas siap diunduh: {name}", "filename": name}, bytes(resp.body), name
            try:
                return json.loads(bytes(resp.body) or b"{}")
            except ValueError:
                return {"summary": "Selesai"}
        return resp if isinstance(resp, dict) else {"summary": "Selesai"}
    return start_job(kind, actor, work)


# --- tugas berkala V59 (dipanggil penjadwal bagian 09 setiap menit) ---------------------------------
V59_PERIODIC: list[Any] = []


def _jobs_cleanup_tick() -> None:
    with db() as conn:
        last = _meta_get(conn, "last_jobs_cleanup", "") or ""
    if last and (datetime.now(timezone.utc) - datetime.fromisoformat(last)).total_seconds() < 3600:
        return
    JOBS.cleanup()
    with db() as conn:
        _meta_set(conn, "last_jobs_cleanup", utc_now())


V59_PERIODIC.append(_jobs_cleanup_tick)


def run_v59_periodic() -> None:
    for fn in V59_PERIODIC:
        try:
            fn()
        except Exception:
            logging.getLogger("shelter").exception("Tugas berkala V59 gagal: %s", getattr(fn, "__name__", fn))
