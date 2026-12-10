"""Log Aktivitas: filter, ekspor, verifikasi rantai hash, arsip."""
from __future__ import annotations

import hashlib
import json
import re
from datetime import datetime, timedelta, timezone
from typing import Any

from app.core import dbcompat as dbapi
from app.core.database import utc_now
from app.domains.auth.service import AUDIT_ARCHIVE_DIR, AUDIT_RETENTION_DAYS, ROLE_LABELS, _now, _wib_tz, write_audit


# ---------- V54: Log Aktivitas — filter & halaman di server, ekspor, verifikasi rantai, arsip ----------
def _audit_where(username: str | None, action: str | None, q: str | None, date_from: str | None, date_to: str | None,
                 entity_type: str | None, entity_id: str | None) -> tuple[str, list[Any]]:
    from app.domains.projects.module_store import _valid_date_text  # impor tertunda (hindari impor melingkar)
    clauses, params = [], []
    if username:
        clauses.append("username=?"); params.append(username.strip().lower())
    if action:
        acts = [a for a in str(action).split(",") if re.fullmatch(r"[a-z0-9_]{1,60}", a)]
        if acts:
            clauses.append(f"action IN ({','.join('?' * len(acts))})"); params.extend(acts)
    if q:
        clauses.append("(detail LIKE ? OR username LIKE ? OR action LIKE ? OR ip LIKE ?)"); params.extend([f"%{q}%"] * 4)
    tz = _wib_tz()
    if date_from and _valid_date_text(date_from):
        start = datetime.strptime(date_from, "%Y-%m-%d").replace(tzinfo=tz).astimezone(timezone.utc).isoformat()
        clauses.append("at>=?"); params.append(start)
    if date_to and _valid_date_text(date_to):
        end = (datetime.strptime(date_to, "%Y-%m-%d") + timedelta(days=1)).replace(tzinfo=tz).astimezone(timezone.utc).isoformat()
        clauses.append("at<?"); params.append(end)
    if entity_type:
        clauses.append("entity_type=?"); params.append(entity_type)
    if entity_id:
        clauses.append("entity_id=?"); params.append(entity_id)
    return (" WHERE " + " AND ".join(clauses)) if clauses else "", params


def _audit_item(r: Any) -> dict[str, Any]:
    d = dict(r)
    d.pop("prev_hash", None)
    d["role_label"] = ROLE_LABELS.get(r["role"], r["role"])
    return d


def archive_old_audit(conn: dbapi.Connection, days: int | None = None, actor: dict[str, Any] | None = None) -> dict[str, Any]:
    """Pindahkan log yang lebih tua dari masa simpan ke file arsip (JSON Lines gzip) lalu hapus dari database."""
    days = AUDIT_RETENTION_DAYS if days is None else days
    if not days:
        return {"archived": 0}
    cutoff = (_now() - timedelta(days=days)).isoformat()
    rows = conn.execute("SELECT * FROM audit_log WHERE at<? ORDER BY id", (cutoff,)).fetchall()
    if not rows:
        return {"archived": 0}
    import gzip
    AUDIT_ARCHIVE_DIR.mkdir(parents=True, exist_ok=True)
    name = f"audit-{rows[0]['id']}-{rows[-1]['id']}-{datetime.now(_wib_tz()).strftime('%Y%m%d%H%M%S')}.jsonl.gz"
    path = AUDIT_ARCHIVE_DIR / name
    with gzip.open(path, "wt", encoding="utf-8") as fh:
        for r in rows:
            fh.write(json.dumps(dict(r), ensure_ascii=False) + "\n")
    last_hash = rows[-1]["row_hash"]
    conn.execute("INSERT INTO app_meta(key,value,updated_at) VALUES('audit_archiving','1',?) ON CONFLICT(key) DO UPDATE SET value='1'", (utc_now(),))
    conn.execute("DELETE FROM audit_log WHERE id<=?", (rows[-1]["id"],))
    conn.execute("UPDATE app_meta SET value='0' WHERE key='audit_archiving'")
    conn.execute("INSERT INTO app_meta(key,value,updated_at) VALUES('audit_chain_anchor',?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at",
                 (last_hash, utc_now()))
    write_audit(conn, actor or {"username": "sistem"}, "audit_archived",
                {"file": name, "rows": len(rows), "until": rows[-1]["at"], "sha256": hashlib.sha256(path.read_bytes()).hexdigest()})
    return {"archived": len(rows), "file": name}
