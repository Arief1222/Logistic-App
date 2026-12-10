"""Membaca proyek Gateway langsung dari module_store (prefix workspace identik dengan modul)."""
from __future__ import annotations

import re
from typing import Any

from app.core import dbcompat as dbapi
from app.domains.projects import store as project_store

# --- Absensi, Salary & Invoice: baca proyek GW langsung dari module_store -------------------
# Logika prefix menyalin wsPrefix/legacySite pada modul supaya hasilnya identik.
ABSENSI_MASTER_CHUNKS = ["all"] + [f"all~{i}" for i in range(1, 20)]


def _absensi_ws_prefix(gw: str, site: str) -> str:
    site = str(site or "").strip().upper()
    if gw == "SEA" and not site:
        return ""
    if gw == "SUB" and (not site or site == "MALAM"):
        return "sub_"
    return gw.lower() + "_" + re.sub(r"[^a-z0-9]+", "", site.lower()) + "_"


def _absensi_site_for_prefix(prefix: str) -> str:
    prefix = (prefix or "").lower()
    if prefix == "" or prefix.startswith("sea_"):
        return "GW SEA"
    if prefix.startswith("sub_"):
        return "GW SUB"
    m = re.match(r"([a-z0-9]{1,8})_", prefix)  # V47: GW tambahan (mis. bdg__ → GW BDG)
    return f"GW {m.group(1).upper()}" if m else ""


def _absensi_doc(conn: dbapi.Connection, doc_id: str) -> Any:
    return project_store.get(conn, "absensi", doc_id)


def _absensi_master_list(conn: dbapi.Connection, prefix: str) -> list[dict[str, Any]] | None:
    parts = [_absensi_doc(conn, f"{prefix}master--{chunk}") for chunk in ABSENSI_MASTER_CHUNKS]
    if all(p is None for p in parts):
        return None
    result: list[dict[str, Any]] = []
    for part in parts:
        if isinstance(part, dict) and isinstance(part.get("list"), list):
            result.extend(x for x in part["list"] if isinstance(x, dict))
    return result


def _absensi_employee_type(value: Any) -> str:
    value = str(value or "").upper()
    return "PHL" if value == "PHL" else "Reguler" if value == "REGULER" else "Belum ditentukan"


def collect_absensi_project_employees(conn: dbapi.Connection) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    from app.core.files import normalize_identity  # impor tertunda (hindari impor melingkar)
    config = _absensi_doc(conn, "config--proyekgw") or {}
    projects = config.get("list") if isinstance(config, dict) else None
    workspaces: dict[str, str] = {"": "GW SEA"}  # workspace dasar modul = GW SEA
    for project in projects if isinstance(projects, list) else []:
        if not isinstance(project, dict) or not re.fullmatch(r"[A-Z0-9]{1,8}", str(project.get("gw") or "")):
            continue
        gw = project["gw"]
        site = project.get("site")
        if site is None:
            site = ("PAGI" if re.search(r"PAGI", str(project.get("nama") or ""), re.I) else "MALAM") if gw == "SUB" else ""
        prefix = _absensi_ws_prefix(gw, site)
        workspaces.setdefault(prefix, _absensi_site_for_prefix(prefix) or f"GW {gw}")
    items: list[dict[str, Any]] = []
    summary: list[dict[str, Any]] = []
    seen: set[str] = set()
    for prefix, site_name in workspaces.items():
        members = _absensi_master_list(conn, prefix)
        if members is None:
            continue
        count = 0
        for m in members:
            name = str(m.get("nama") or "").strip()
            if not name:
                continue
            nik = str(m.get("nik") or "").strip()
            key = ("nik:" + nik) if re.fullmatch(r"\d{16}", nik) else ("name:" + normalize_identity(name) + "|" + site_name.casefold())
            if key in seen:
                continue
            seen.add(key)
            count += 1
            items.append({"employee_name": name, "company_name": "shelter", "employment_type": _absensi_employee_type(m.get("tipe")),
                          "nik": nik, "phone_number": m.get("hp") or "", "bank_name": m.get("bank") or "",
                          "bank_account_number": m.get("rek") or "", "bank_account_holder": m.get("atas") or "",
                          "site_name": site_name})
        summary.append({"workspace": prefix or "(dasar)", "site_name": site_name, "employees": count})
    return items, summary
