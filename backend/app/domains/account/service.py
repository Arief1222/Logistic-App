"""Profil & akun pengguna yang sedang login: sesi aktif, riwayat login, 2FA, pemulihan, aktivasi."""
from __future__ import annotations

from typing import Any


def _session_item(row: Any, current: str) -> dict[str, Any]:
    return {"id": row["token_hash"][:16], "created_at": row["created_at"], "last_seen_at": row["last_seen_at"],
            "expires_at": row["expires_at"], "user_agent": row["user_agent"], "ip": row["ip"],
            "current": row["token_hash"] == current}
