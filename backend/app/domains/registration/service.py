"""Pendaftaran akun mandiri dan persetujuannya."""
from __future__ import annotations

import json
import logging
import os
from datetime import timedelta
from typing import Any

from fastapi import HTTPException

from app.core import dbcompat as dbapi
from app.core.database import utc_now
from app.domains.auth.service import ROLE_LABELS, _now, write_audit
from app.domains.notifications.service import notify_users

# ---------- V32: pendaftaran akun mandiri + persetujuan ----------
REGISTRABLE_ROLES = ("personalia", "recruitment", "bpjs")
MAX_PENDING_REQUESTS = 100
MAX_REQUESTS_PER_IP_PER_HOUR = 5
# V54: pendaftaran yang tidak diputuskan dalam N hari otomatis ditolak (kedaluwarsa) agar antrean tidak penuh.
REGISTRATION_EXPIRE_DAYS = max(1, int(os.getenv("REGISTRATION_EXPIRE_DAYS", "14")))
CHANGE_REQUEST_EXPIRE_DAYS = max(1, int(os.getenv("CHANGE_REQUEST_EXPIRE_DAYS", "14")))


def expire_stale_requests(conn: dbapi.Connection) -> None:
    from app.domains.approvals.service import CHANGE_KIND_LABELS  # impor tertunda (hindari impor melingkar)
    from app.domains.pkhl.zip_import import discard_pkhl_staging  # impor tertunda (hindari impor melingkar)
    cutoff = (_now() - timedelta(days=REGISTRATION_EXPIRE_DAYS)).isoformat()
    rows = conn.execute("SELECT id, username FROM account_requests WHERE status='pending' AND created_at<?", (cutoff,)).fetchall()
    for r in rows:
        conn.execute("UPDATE account_requests SET status='rejected', decided_at=?, decided_by='sistem', decision_note=? WHERE id=?",
                     (utc_now(), f"Kedaluwarsa otomatis: tidak diputuskan dalam {REGISTRATION_EXPIRE_DAYS} hari", r["id"]))
        write_audit(conn, {"username": "sistem"}, "registration_expired", {"username": r["username"]}, "account_request", r["id"])
    cutoff2 = (_now() - timedelta(days=CHANGE_REQUEST_EXPIRE_DAYS)).isoformat()
    for r in conn.execute("SELECT id, kind, requested_by_id FROM change_requests WHERE status='pending' AND created_at<?", (cutoff2,)).fetchall():
        conn.execute("UPDATE change_requests SET status='expired', decided_at=?, decided_by='sistem', decision_note=? WHERE id=?",
                     (utc_now(), f"Kedaluwarsa otomatis setelah {CHANGE_REQUEST_EXPIRE_DAYS} hari", r["id"]))
        write_audit(conn, {"username": "sistem"}, "change_request_expired", {"kind": r["kind"]}, "change_request", r["id"])
        try:  # V59: file sementara impor ZIP PKHL yang kedaluwarsa dihapus
            pl = json.loads(conn.execute("SELECT payload_json FROM change_requests WHERE id=?", (r["id"],)).fetchone()[0] or "{}")
            if pl.get("scope") == "pkhl_zip":
                discard_pkhl_staging(str(pl.get("token") or ""))
        except Exception:
            logging.getLogger("shelter").exception("Gagal menghapus file sementara impor ZIP")
        notify_users(conn, [r["requested_by_id"]], "Permintaan persetujuan kedaluwarsa", CHANGE_KIND_LABELS.get(r["kind"], r["kind"]), "settings:approvals", "approval")


def public_request(row: dbapi.Row) -> dict[str, Any]:
    item = {k: row[k] for k in row.keys() if k not in ("password_hash", "client_ip")}
    item["requested_role_label"] = ROLE_LABELS.get(row["requested_role"], row["requested_role"])
    item["approved_role_label"] = ROLE_LABELS.get(row["approved_role"], row["approved_role"]) if row["approved_role"] else ""
    return item


def _pending_request(conn: dbapi.Connection, request_id: str) -> dbapi.Row:
    row = conn.execute("SELECT * FROM account_requests WHERE id=?", (request_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Pendaftaran tidak ditemukan.")
    if row["status"] != "pending":
        raise HTTPException(status_code=409, detail="Pendaftaran ini sudah diputuskan sebelumnya.")
    return row
