"""Log tarik data modul dan ekspor Excel absensi seluruh proyek dalam satu Gateway."""
from __future__ import annotations

import re


# --- V53: Export Excel seluruh absensi proyek dalam 1 GW --------------------------------------
def gateway_label(name: str) -> str:
    """V59 (Bagian E): nama tampil "GW SEA" → "Gateway SEA". Data lama (config gwdef) tidak dimigrasi."""
    return re.sub(r"^GW(?= [A-Za-z])", "Gateway", str(name or "").strip())



GW_DEFAULT_SHIFTS = {"SUB": ["PAGI", "MALAM"], "SEA": []}


def _gw_months_between(start: str, end: str) -> list[str]:
    y, m = int(start[:4]), int(start[5:7])
    ey, em = int(end[:4]), int(end[5:7])
    out = []
    while (y, m) <= (ey, em) and len(out) < 24:
        out.append(f"{y:04d}-{m:02d}")
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)
    return out
