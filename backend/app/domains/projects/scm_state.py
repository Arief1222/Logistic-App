"""State proyek SCM per baris dan pemindahan data lama (pratinjau → terapkan)."""
from __future__ import annotations

import base64
import json
from typing import Any, Callable

from fastapi import HTTPException

from app.core import dbcompat as dbapi
from app.core.database import db, utc_now
from app.domains.auth.service import actor_sites
from app.domains.backup.service import _meta_get, _meta_set
from app.domains.projects import store as project_store
from app.domains.projects.module_files import _mf_path
from app.domains.projects.module_store import _unwrap_module_key

# ===========================================================================
# V58 — Proyek per baris: state SCM tanpa enkripsi, pemindahan data lama (pratinjau → terapkan)
# ===========================================================================
SCM_STATE_MAX_BYTES = 40_000_000


def _scope_fn(actor: dict[str, Any]) -> Callable[[str], bool]:
    sites = actor_sites(actor)
    if sites is None:
        return lambda s: True
    return lambda s: s != "\0" and str(s or "").strip().casefold() in sites


def _scm_rev(conn: dbapi.Connection) -> int:
    return int((_meta_get(conn, "scm_state_rev", 0) or 0))


def _scm_legacy_state(conn: dbapi.Connection) -> dict[str, Any] | None:
    """Buka brankas SCM lama (terenkripsi AES-GCM dengan kunci modul di server)."""
    meta = project_store.get(conn, "jnt", "vault-meta")
    if not isinstance(meta, dict):
        return None
    n = int(meta.get("n") or 1)
    parts = []
    for i in range(n):
        c = project_store.get(conn, "jnt", f"vault-c{i}") or {}
        parts.append(str(c.get("x") or ""))
    d = "".join(parts)
    if not d:
        return None
    row = conn.execute("SELECT value FROM app_meta WHERE key='module_vault_key:jnt'").fetchone()
    if not row:
        raise HTTPException(status_code=500, detail="Kunci data SCM lama tidak ditemukan; data lama tidak bisa dibuka.")
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    key = base64.b64decode(_unwrap_module_key(row["value"]))
    try:
        plain = AESGCM(key).decrypt(base64.b64decode(meta["iv"]), base64.b64decode(d), None)
    except Exception:
        raise HTTPException(status_code=500, detail="Data SCM lama tidak bisa dibuka dengan kunci server (kemungkinan dibuat dengan kata sandi lama).")
    state = json.loads(plain.decode("utf-8"))
    return state if isinstance(state, dict) else None


def _canon(v: Any) -> str:
    return json.dumps(v, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def _project_migration(apply: bool) -> dict[str, Any]:
    """Pindahkan data GW & SCM ke baris. apply=False: dijalankan di dalam transaksi lalu dibatalkan (pratinjau)."""
    report: dict[str, Any] = {"gw": {"workspaces": {}, "docs": 0, "members": 0, "entries": 0}, "scm": {"projects": [], "found": False},
                              "differences": [], "applied": False}
    conn = db()
    try:
        conn.execute("BEGIN IMMEDIATE")
        if project_store.rows_enabled(conn):
            report["already"] = True
        conn.execute("""INSERT INTO app_meta(key,value,updated_at) VALUES('projects_rows','1',?)
            ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at""", (utc_now(),))
        # GW
        linker = project_store.Linker(conn)
        docs = conn.execute("SELECT doc_id, payload_json FROM module_store WHERE module='absensi'").fetchall()
        for d in docs:
            doc_id = d["doc_id"]
            kind = project_store.gw_kind(doc_id)
            if d["payload_json"] == project_store.MARKER:
                continue
            try:
                data = json.loads(d["payload_json"])
            except ValueError:
                report["differences"].append({"module": "Gateway", "doc": doc_id, "issue": "JSON rusak, dibiarkan"}); continue
            if doc_id == "config--proyekgw":
                project_store.gw_sync_catalog(conn, data)
            if not kind:
                continue
            project_store.gw_decompose(conn, doc_id, data, linker)
            back = project_store.gw_compose(conn, doc_id, fill_identity=False)
            if _canon(back) != _canon(data):
                report["differences"].append({"module": "Gateway", "doc": doc_id, "issue": "hasil baca ulang berbeda"})
                continue
            conn.execute("UPDATE module_store SET payload_json=? WHERE module='absensi' AND doc_id=?", (project_store.MARKER, doc_id))
            pf = (project_store.GW_MASTER_RE.match(doc_id) or project_store.GW_DAY_RE.match(doc_id)).group("pf")
            ws = report["gw"]["workspaces"].setdefault(project_store.gw_site_for_prefix(pf) + (f" ({pf.rstrip('_')})" if pf else ""),
                                                       {"members": 0, "entries": 0, "days": 0})
            if kind == "master":
                ws["members"] += len(data.get("list") or []); report["gw"]["members"] += len(data.get("list") or [])
            else:
                ws["entries"] += len(data.get("e") or []); ws["days"] += 1; report["gw"]["entries"] += len(data.get("e") or [])
            report["gw"]["docs"] += 1
        for d in conn.execute("SELECT doc_id, payload_json FROM module_store WHERE module='absensi' AND doc_id LIKE '%absen--%'").fetchall():
            try:
                project_store.gw_refresh_ov(conn, d["doc_id"], json.loads(d["payload_json"]))
            except ValueError:
                pass
        # SCM
        state = _scm_legacy_state(conn)
        if state:
            report["scm"]["found"] = True
            project_store.scm_decompose(conn, state, username="migrasi", linker=linker)
            back = project_store.scm_compose(conn, fill_identity=False) or {}
            for pid, p in (state.get("ps") or {}).items():
                b = (back.get("ps") or {}).get(pid)
                emps = p.get("emps") or []
                report["scm"]["projects"].append({"name": p.get("name"), "period": f"{p.get('start', '')} – {p.get('end', '')}", "employees": len(emps),
                                                  "hadir": sum(1 for e in emps if isinstance(e, dict) for v in (e.get("a") or {}).values() if v == "H"),
                                                  "same": _canon(b) == _canon(p)})
                if _canon(b) != _canon(p):
                    report["differences"].append({"module": "SCM", "doc": p.get("name"), "issue": "hasil baca ulang berbeda"})
            rest_a = {k: v for k, v in state.items() if k != "ps"}
            rest_b = {k: v for k, v in back.items() if k != "ps"}
            if _canon(rest_a) != _canon(rest_b):
                report["differences"].append({"module": "SCM", "doc": "pengaturan", "issue": "hasil baca ulang berbeda"})
            conn.execute("DELETE FROM module_store WHERE module='jnt' AND (doc_id LIKE 'vault-c%' OR doc_id='vault-meta')")
            _meta_set(conn, "scm_state_rev", 1)
        linked = conn.execute("SELECT COUNT(*) n, SUM(employee_id IS NOT NULL) l FROM proj_members").fetchone()
        report["linked_master"] = {"members": linked["n"] or 0, "linked": linked["l"] or 0}
        if apply and not report["differences"]:
            _meta_set(conn, "project_migration", {"at": utc_now(), "report": {k: v for k, v in report.items() if k != "differences"}})
            conn.execute("COMMIT")
            report["applied"] = True
            report["images"] = _plainify_module_files()
        else:
            conn.execute("ROLLBACK")
    except Exception:
        try:
            conn.execute("ROLLBACK")
        except dbapi.Error:
            pass
        raise
    finally:
        conn.close()
    return report


def _plainify_module_files() -> dict[str, int]:
    """Gambar absensi SCM di server yang dulu dienkripsi dibuka sekali dengan kunci modul (V58: tanpa enkripsi)."""
    out = {"converted": 0, "failed": 0}
    with db() as conn:
        row = conn.execute("SELECT value FROM app_meta WHERE key='module_vault_key:jnt'").fetchone()
        ids = [r["id"] for r in conn.execute("SELECT id FROM module_files WHERE module='jnt'")]
    if not row or not ids:
        return out
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    aes = AESGCM(base64.b64decode(_unwrap_module_key(row["value"])))
    for fid in ids:
        path = _mf_path("jnt", fid)
        try:
            j = json.loads(path.read_text("utf-8"))
            if not j.get("iv"):
                continue
            d = aes.decrypt(base64.b64decode(j["iv"]), base64.b64decode(j["d"]), None)
            m = aes.decrypt(base64.b64decode(j["mi"]), base64.b64decode(j["m"]), None)
            j.update({"iv": "", "mi": "", "d": base64.b64encode(d).decode(), "m": base64.b64encode(m).decode()})
            path.write_text(json.dumps(j, separators=(",", ":")), "utf-8")
            out["converted"] += 1
        except Exception:
            out["failed"] += 1
    return out
