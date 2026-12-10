"""Dokumen PKWT/PKHL dari templat, penomoran otomatis, keputusan perpanjangan."""
from __future__ import annotations

import json
from typing import Any

from fastapi import HTTPException

from app.core import dbcompat as dbapi
from app.core.config import DATA_DIR
from app.core.database import db
from app.domains.backup.service import _meta_get
from app.domains.contracts import templates as contract_templates
from app.domains.documents.common import pkhl_info_map, pkwt_info_map

TEMPLATE_DIR = DATA_DIR / "templates"
CONTRACT_SETTINGS_DEFAULT = {
    "pkwt": {"pattern": "{SEQ}/PKWT-DIRECT/HRD-SIG/{KODE}/{BULAN_ROMAWI}/{TAHUN}", "next_seq": 1},
    "pkhl": {"pattern": "{SEQ}/PKHL/HRD-SIG/{KODE}/{BULAN_ROMAWI}/{TAHUN}", "next_seq": 1},
    "company": {"perusahaan": "PT SHELTER INDONESIA GEMILANG", "alamat_perusahaan": "", "pihak_pertama": "", "jabatan_pihak_pertama": "Branch Manager",
                "kota": "Surabaya"},
    "sites": {},
}


def init_db_v57c() -> None:
    with db() as conn:
        for table in ("pkwt_contracts", "pkhl_documents"):
            cols = {r["name"] for r in conn.execute(f"PRAGMA table_info({table})").fetchall()}
            for column in ("renewal_decision", "renewal_note", "renewal_at", "renewal_by"):
                if column not in cols:
                    conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} TEXT NOT NULL DEFAULT ''")
        conn.execute("""CREATE TABLE IF NOT EXISTS contract_numbers (number TEXT PRIMARY KEY, kind TEXT NOT NULL, employee_id TEXT NOT NULL DEFAULT '',
            employee_name TEXT NOT NULL DEFAULT '', start_date TEXT NOT NULL DEFAULT '', end_date TEXT NOT NULL DEFAULT '', created_by TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL)""")


def _contract_settings(conn: dbapi.Connection) -> dict[str, Any]:
    cur = _meta_get(conn, "contract_settings", {}) or {}
    out = json.loads(json.dumps(CONTRACT_SETTINGS_DEFAULT))
    for k, v in cur.items():
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k].update(v)
    return out


def _template_bytes(kind: str) -> tuple[bytes, bool]:
    path = TEMPLATE_DIR / f"{kind}.docx"
    if path.is_file():
        return path.read_bytes(), True
    return contract_templates.default_template(kind), False


def _kind_or_404(kind: str) -> str:
    if kind not in ("pkwt", "pkhl"):
        raise HTTPException(status_code=404, detail="Jenis dokumen harus pkwt atau pkhl.")
    return kind


# Peringatan: keputusan perpanjangan mengubah pesan kontrak berakhir
def _alerts_step_renewal(data: dict[str, Any], actor: dict[str, Any], site: str | None = None) -> dict[str, Any]:
    """Langkah peringatan: keputusan perpanjangan kontrak mengubah label 'segera berakhir'."""
    with db() as conn:
        dec = {}
        for kind, info in (("pkwt", pkwt_info_map(conn)), ("pkhl", pkhl_info_map(conn))):
            for emp_id, i in info.items():
                cur = i.get("current") or {}
                if cur.get("renewal_decision"):
                    dec[(kind, emp_id)] = (cur["renewal_decision"], cur.get("renewal_note", ""))
    for it in data["items"]:
        d = dec.get((it["menu"], it.get("employee_id")))
        if not d:
            continue
        new = []
        for i in it["issues"]:
            if i["key"] == "soon" and d[0] == "tidak":
                new.append({"key": "not_renewed", "level": "violet", "label": "Tidak diperpanjang — siapkan pengakhiran"})
            elif i["key"] == "expired" and d[0] == "tidak":
                new.append({"key": "ended_not_renewed", "level": "amber", "label": "Kontrak selesai (tidak diperpanjang) — ubah status karyawan"})
            elif i["key"] in ("soon", "expired") and d[0] == "perpanjang":
                new.append({**i, "label": i["label"] + " · akan diperpanjang, buat kontrak baru"})
            else:
                new.append(i)
        it["issues"] = new
        it["decision"] = d[0]
        rank = {"red": 0, "amber": 1, "violet": 2, "blue": 3}
        it["level"] = min((x["level"] for x in new), key=lambda l: rank.get(l, 9))
    rank = {"red": 0, "amber": 1, "violet": 2, "blue": 3}
    data["items"].sort(key=lambda x: (rank.get(x["level"], 9), x["days_left"] if x["days_left"] is not None else 99999, str(x["employee_name"]).casefold()))
    data["counts"] = {lvl: sum(1 for x in data["items"] if x["level"] == lvl) for lvl in rank}
    return data
