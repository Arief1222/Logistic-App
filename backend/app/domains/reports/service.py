"""Angka bulanan per site, pencocokan rekening lintas modul, riwayat penempatan."""
from __future__ import annotations

import json
import logging
import re
from datetime import datetime

from app.core.database import db, utc_now
from app.domains.auth.service import _wib_today, _wib_tz


# ===========================================================================
# V57 — Laporan lintas modul, jumlah karyawan per site, rekening lintas modul, riwayat penempatan
# ===========================================================================
def init_db_v57e() -> None:
    with db() as conn:
        conn.execute("""CREATE TABLE IF NOT EXISTS module_history (module TEXT NOT NULL, project_key TEXT NOT NULL, period TEXT NOT NULL,
            site TEXT NOT NULL DEFAULT '', name TEXT NOT NULL DEFAULT '', hc REAL NOT NULL DEFAULT 0, hadir REAL NOT NULL DEFAULT 0,
            upah REAL NOT NULL DEFAULT 0, tagihan REAL NOT NULL DEFAULT 0, updated_at TEXT NOT NULL, PRIMARY KEY(module, project_key))""")
        conn.execute("""CREATE TABLE IF NOT EXISTS headcount_daily (day TEXT NOT NULL, site TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 0,
            reguler INTEGER NOT NULL DEFAULT 0, phl INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(day, site))""")
        # isi riwayat dari ringkasan modul yang sudah ada
        try:
            row = conn.execute("SELECT value FROM app_meta WHERE key='module_summary'").fetchone()
            ms = json.loads(row["value"]) if row else {}
            for module, bucket in (ms or {}).items():
                for key, it in (bucket or {}).items():
                    if re.fullmatch(r"\d{4}-\d{2}", str(it.get("period") or "")):
                        conn.execute("""INSERT OR IGNORE INTO module_history(module,project_key,period,site,name,hc,hadir,upah,tagihan,updated_at)
                            VALUES(?,?,?,?,?,?,?,?,?,?)""", (module, key, it["period"], it.get("site") or it.get("group") or "", it.get("name") or key,
                                                             it.get("hc") or 0, it.get("hadir") or 0, it.get("upah") or 0, it.get("tagihan") or 0, it.get("updated_at") or utc_now()))
        except Exception:
            logging.getLogger("shelter").exception("Gagal mengisi riwayat modul awal")


def daily_snapshot() -> None:
    """Catat jumlah karyawan aktif per site sekali sehari (dipanggil penjadwal)."""
    day = _wib_today()
    with db() as conn:
        if conn.execute("SELECT 1 FROM headcount_daily WHERE day=? LIMIT 1", (day,)).fetchone():
            return
        for r in conn.execute("""SELECT COALESCE(NULLIF(TRIM(site_name),''),'(belum ditempatkan)') AS site, COUNT(*) n,
                SUM(employment_type='Reguler') reg, SUM(employment_type='PHL') phl FROM employees WHERE employment_status='aktif' GROUP BY 1""").fetchall():
            conn.execute("""INSERT INTO headcount_daily(day,site,active,reguler,phl) VALUES(?,?,?,?,?) ON CONFLICT(day,site)
                DO UPDATE SET active=excluded.active, reguler=excluded.reguler, phl=excluded.phl""", (day, r["site"], r["n"], r["reg"] or 0, r["phl"] or 0))


def _months_back(n: int) -> list[str]:
    now = datetime.now(_wib_tz())
    y, m = now.year, now.month
    out = []
    for _ in range(n):
        out.append(f"{y:04d}-{m:02d}")
        m -= 1
        if m == 0:
            y, m = y - 1, 12
    return list(reversed(out))
