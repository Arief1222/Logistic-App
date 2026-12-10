"""Penjadwal latar belakang: cadangan harian, ringkasan harian, tugas berkala."""
from __future__ import annotations

import logging
import threading as _threading
from datetime import datetime

from app.core.database import db
from app.domains.auth.service import _wib_tz
from app.domains.backup.service import BACKUP_HOUR, DIGEST_HOUR, SCHEDULER_ENABLED, _meta_get, run_backup
from app.domains.digest.service import run_digest


def _scheduler_tick() -> None:
    from app.domains.jobs.service import run_v59_periodic  # impor tertunda (hindari impor melingkar)
    from app.domains.reports.service import daily_snapshot  # impor tertunda (hindari impor melingkar)
    now = datetime.now(_wib_tz())
    today = now.strftime("%Y-%m-%d")
    with db() as conn:
        last_b = (_meta_get(conn, "last_backup", {}) or {}).get("at", "")
        last_d = (_meta_get(conn, "last_digest", {}) or {}).get("at", "")
    last_b_day = datetime.fromisoformat(last_b).astimezone(_wib_tz()).strftime("%Y-%m-%d") if last_b else ""
    last_d_day = datetime.fromisoformat(last_d).astimezone(_wib_tz()).strftime("%Y-%m-%d") if last_d else ""
    if now.hour >= BACKUP_HOUR and last_b_day != today:
        try:
            run_backup(None, "terjadwal")
        except Exception:
            logging.getLogger("shelter").exception("Cadangan terjadwal gagal")
    if now.hour >= DIGEST_HOUR and last_d_day != today:
        try:
            run_digest(None)
        except Exception:
            logging.getLogger("shelter").exception("Ringkasan harian gagal")
    try:
        daily_snapshot()
    except NameError:
        pass
    except Exception:
        logging.getLogger("shelter").exception("Snapshot harian gagal")
    try:  # V59: pembersihan job lama, retensi PKHL 6 bulan, dll. (didaftarkan di bagian 15+)
        run_v59_periodic()
    except NameError:
        pass


def _scheduler_loop() -> None:
    import time as _t
    _t.sleep(20)
    while True:
        try:
            _scheduler_tick()
        except Exception:
            logging.getLogger("shelter").exception("Penjadwal gagal")
        _t.sleep(60)


_SCHED_STARTED = False


def start_scheduler() -> None:
    global _SCHED_STARTED
    if _SCHED_STARTED or not SCHEDULER_ENABLED:
        return
    _SCHED_STARTED = True
    _threading.Thread(target=_scheduler_loop, name="shelter-scheduler", daemon=True).start()
