"""Penyimpanan pusat modul Gateway/SCM dan sinkron karyawan dari modul ke Master Data."""
from __future__ import annotations

import base64
import hashlib
import json
import re
import secrets
import uuid
from datetime import datetime, timedelta
from typing import Any

from fastapi import HTTPException, Request
from fastapi.responses import JSONResponse

from app.core import dbcompat as dbapi
from app.core.database import utc_now
from app.domains.auth.service import _now, write_audit
from app.domains.employees.records import MODULE_KEY_SECRET, record_history
from app.domains.notifications.service import notify_users, users_with_access


# ---------- Modul GW / SCM: penyimpanan pusat ----------
def _module_audit(conn: dbapi.Connection, actor: dict[str, Any] | None, action: str, module: str, doc_id: str, extra: dict[str, Any]) -> None:
    """Catat simpan/hapus data modul. Simpan otomatis yang berulang untuk dokumen & pengguna yang sama dalam 10 menit digabung."""
    if action == "module_doc_saved":
        since = (_now() - timedelta(minutes=10)).isoformat()
        if conn.execute("SELECT 1 FROM audit_log WHERE action=? AND username=? AND entity_type=? AND entity_id=? AND at>? LIMIT 1",
                        (action, (actor or {}).get("username", ""), "module:" + module, doc_id, since)).fetchone():
            return
    write_audit(conn, actor, action, {"module": module, "doc_id": doc_id, **extra}, "module:" + module, doc_id)


def _key_wrap_secret() -> bytes:
    return hashlib.sha256(("shelter-module-key:" + MODULE_KEY_SECRET).encode("utf-8")).digest()


def _wrap_module_key(raw_b64: str) -> str:
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    nonce = secrets.token_bytes(12)
    ct = AESGCM(_key_wrap_secret()).encrypt(nonce, raw_b64.encode("ascii"), b"module-key")
    return "wrapped:v1:" + base64.b64encode(nonce + ct).decode("ascii")


def _unwrap_module_key(stored: str) -> str:
    if not stored.startswith("wrapped:v1:"):
        return stored
    if not MODULE_KEY_SECRET:
        raise HTTPException(status_code=500, detail="Kunci modul terbungkus tetapi MODULE_KEY_SECRET belum diisi di .env server.")
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    blob = base64.b64decode(stored[len("wrapped:v1:"):])
    try:
        return AESGCM(_key_wrap_secret()).decrypt(blob[:12], blob[12:], b"module-key").decode("ascii")
    except Exception:
        raise HTTPException(status_code=500, detail="MODULE_KEY_SECRET tidak cocok dengan kunci modul yang tersimpan.")


async def _nik_conflict_handler(request: Request, exc: Exception):
    """V61: 1 NIK = 1 site + 1 jenis kerja. 422 (bukan 409) agar modul tidak mengira data diubah pengguna lain."""
    return JSONResponse(status_code=422, content={"detail": str(exc), "code": "nik_conflict", "conflicts": exc.items[:50]})


DEFAULT_EMPLOYEE_SITES = ("GW SEA", "GW SUB", "Nabati Surabaya", "Nabati Malang", "Leno", "Snackita", "BYD", "Wankai", "Advance", "Langgeng", "Qibang", "Aucma")


EMPLOYEE_STATUSES = {"aktif": "Aktif", "resign": "Resign", "blacklist": "Blacklist"}


def find_blacklisted(conn: dbapi.Connection, name: str, nik: str = "") -> dbapi.Row | None:
    """Karyawan Blacklist yang cocok: NIK sama, atau nama sama bila salah satu NIK kosong (V54: namesake ber-NIK beda tidak ditahan)."""
    from app.core.files import normalize_identity  # impor tertunda (hindari impor melingkar)
    if nik:
        row = conn.execute("SELECT * FROM employees WHERE nik=? AND employment_status='blacklist' LIMIT 1", (nik,)).fetchone()
        if row:
            return row
        return conn.execute("SELECT * FROM employees WHERE normalized_name=? AND employment_status='blacklist' AND nik='' LIMIT 1",
                            (normalize_identity(name),)).fetchone()
    return conn.execute("SELECT * FROM employees WHERE normalized_name=? AND employment_status='blacklist' LIMIT 1", (normalize_identity(name),)).fetchone()


def queue_blacklist_review(conn: dbapi.Connection, row: dbapi.Row, source: str, payload: dict[str, Any], requested_by: str = "") -> bool:
    """Catat kemunculan kembali karyawan blacklist. Satu antrean terbuka per karyawan per sumber."""
    open_row = conn.execute("SELECT id FROM employee_reviews WHERE kind='blacklist' AND employee_id=? AND source=? AND status='pending'",
                            (row["id"], source)).fetchone()
    data = json.dumps({k: v for k, v in payload.items() if k != "blacklist_ack"}, ensure_ascii=False)[:20000]
    if open_row:
        conn.execute("UPDATE employee_reviews SET payload_json=?, created_at=? WHERE id=?", (data, utc_now(), open_row["id"]))
        return False
    conn.execute("""INSERT INTO employee_reviews(id,kind,employee_id,source,payload_json,reason,requested_by,created_at)
        VALUES(?,?,?,?,?,?,?,?)""", (str(uuid.uuid4()), "blacklist", row["id"], source, data,
        f"{row['employee_name']} berstatus Blacklist ({row['status_note'] or 'tanpa keterangan'}) muncul kembali", requested_by, utc_now()))
    notify_users(conn, users_with_access(conn, "blacklist", "edit"), "Karyawan Blacklist muncul kembali",
                 f"{row['employee_name']} (sumber: {source}). Data ditahan sampai diputuskan.", "settings:approvals", "approval")
    return True


def normalize_site(value: Any) -> str:
    return re.sub(r"\s+", " ", str(value or "").strip())[:120]


def canonical_site(conn: dbapi.Connection, value: Any) -> str:
    """Return the folder's stored spelling for a site, creating the folder if needed."""
    name = normalize_site(value)
    if not name:
        return ""
    normalized = name.casefold()
    row = conn.execute("SELECT name FROM employee_sites WHERE normalized_name=?", (normalized,)).fetchone()
    if row:
        return row["name"]
    conn.execute("INSERT OR IGNORE INTO employee_sites(name, normalized_name, created_at) VALUES(?,?,?)", (name, normalized, utc_now()))
    return name


def _valid_date_text(value: str) -> str:
    value = str(value or "").strip()[:10]
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
        return ""
    try:
        datetime.strptime(value, "%Y-%m-%d")
    except ValueError:
        return ""
    return value


SYNC_PROFILE_FIELDS = ["nik", "phone_number", "address", "date_of_birth", "bank_name", "bank_account_number",
                       "bank_account_holder", "bpjs_number", "join_date"]


def apply_employee_sync(conn: dbapi.Connection, items: list[Any], source: str = "sync", requested_by: str = "",
                        actor: dict[str, Any] | None = None, allow_blacklisted: set[str] | None = None,
                        details: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    """Tambah/perbarui profil karyawan tanpa menghapus atau mengosongkan data pusat.

    Urutan pencocokan (V54):
      1. NIK 16 digit (NIK ganda di data pusat → konflik),
      2. nama: satu orang bernama sama tanpa NIK → dipakai; semua orang bernama sama punya NIK lain → orang baru
         (dicatat sebagai catatan "nama sama, NIK berbeda" agar bisa diperiksa bila ternyata salah ketik).
    Hanya kolom yang masih kosong yang diisi. Karyawan Blacklist ditahan ke antrean persetujuan
    kecuali id-nya ada di allow_blacklisted ("izinkan sekali").
    """
    from app.core.files import normalize_identity  # impor tertunda (hindari impor melingkar)
    created = updated = unchanged = skipped = matched_by_nik = matched_by_name = blacklist_held = 0
    conflicts: list[dict[str, Any]] = []
    site_conflicts: list[dict[str, Any]] = []
    notes: list[dict[str, Any]] = []
    allow_blacklisted = allow_blacklisted or set()
    actor = actor or {"username": requested_by}

    def detail(i: int, name: str, action: str, reason: str = "", employee_id: str = "", fields: Any = None) -> None:
        if details is not None:
            details.append({"row": i + 1, "name": name, "action": action, "reason": reason, "employee_id": employee_id, "fields": fields or []})

    for i, item in enumerate(items):
        if not isinstance(item, dict):
            skipped += 1; detail(i, "", "invalid", "Baris bukan objek data"); continue
        name = re.sub(r"\s+", " ", str(item.get("employee_name") or "").strip())[:120]
        company = str(item.get("company_name") or "").strip()[:120]
        if not name:
            skipped += 1; detail(i, "", "invalid", "Nama kosong"); continue
        normalized_name, normalized_company = normalize_identity(name), normalize_identity(company)
        nik = str(item.get("nik") or "").strip()
        if nik and not re.fullmatch(r"\d{16}", nik):
            nik = ""
        site_name = canonical_site(conn, item.get("site_name"))
        profile = {
            "nik": nik,
            "phone_number": str(item.get("phone_number") or "").strip()[:30],
            "address": str(item.get("address") or "").strip()[:500],
            "date_of_birth": _valid_date_text(item.get("date_of_birth")),
            "bank_name": str(item.get("bank_name") or "").strip()[:100],
            "bank_account_number": str(item.get("bank_account_number") or "").strip()[:40],
            "bank_account_holder": str(item.get("bank_account_holder") or "").strip()[:120],
            "bpjs_number": str(item.get("bpjs_number") or "").strip()[:30],
            "join_date": _valid_date_text(item.get("join_date")),
        }
        emp_type = str(item.get("employment_type") or "Belum ditentukan")
        if emp_type == "PKHL":  # legacy module value; PKHL is a document, not a position
            emp_type = "PHL"
        if emp_type not in {"Reguler", "PHL", "Belum ditentukan"}:
            emp_type = "Belum ditentukan"

        row = None
        if nik:
            by_nik = conn.execute("SELECT * FROM employees WHERE nik=? ORDER BY is_active DESC, created_at LIMIT 2", (nik,)).fetchall()
            if len(by_nik) > 1:
                conflicts.append({"name": name, "company": company, "site": site_name, "kind": "nik_duplicate",
                                  "reason": "NIK ganda di data pusat; gabungkan data ganda di Master Data terlebih dahulu"})
                skipped += 1; detail(i, name, "conflict", "NIK ganda di data pusat"); continue
            if by_nik:
                row = by_nik[0]; matched_by_nik += 1
        if row is None:
            same_name = conn.execute("SELECT * FROM employees WHERE normalized_name=?", (normalized_name,)).fetchall()
            no_nik = [s for s in same_name if not s["nik"]]
            if same_name and nik:
                if len(same_name) == 1 and len(no_nik) == 1:
                    row = same_name[0]; matched_by_name += 1
                elif not no_nik:
                    notes.append({"name": name, "company": company, "site": site_name, "kind": "namesake",
                                  "reason": f"Nama sama dengan {len(same_name)} karyawan lain yang NIK-nya berbeda — dibuat sebagai orang berbeda. Periksa bila ternyata salah ketik NIK."})
                else:
                    conflicts.append({"name": name, "company": company, "site": site_name, "kind": "ambiguous",
                                      "reason": "Ada karyawan bernama sama yang belum punya NIK; tidak dapat dipastikan orang yang sama. Lengkapi NIK di Master Data"})
                    skipped += 1; detail(i, name, "conflict", "Nama sama, ada data tanpa NIK"); continue
            elif same_name:
                if len(same_name) == 1:
                    row = same_name[0]; matched_by_name += 1
                else:
                    conflicts.append({"name": name, "company": company, "site": site_name, "kind": "ambiguous",
                                      "reason": "Ada lebih dari satu karyawan dengan nama ini; lengkapi NIK agar dapat dicocokkan"})
                    skipped += 1; detail(i, name, "conflict", "Lebih dari satu karyawan bernama sama"); continue

        now = utc_now()
        if row and row["employment_status"] == "blacklist" and row["id"] not in allow_blacklisted:
            if queue_blacklist_review(conn, row, source, {**item, "employee_name": name, "company_name": company}, requested_by):
                blacklist_held += 1
            conflicts.append({"name": name, "company": company, "site": site_name, "kind": "blacklist",
                              "reason": "Berstatus BLACKLIST — data ditahan dan menunggu persetujuan admin"})
            skipped += 1; detail(i, name, "blacklist", "Berstatus Blacklist — ditahan", row["id"]); continue
        if row:
            if nik and row["nik"] and row["nik"] != nik:
                conflicts.append({"name": name, "company": company, "site": site_name, "kind": "nik_mismatch",
                                  "reason": f"NIK berbeda dengan data pusat ({row['employee_name']}); perlu pemeriksaan manual"})
                skipped += 1; detail(i, name, "conflict", "NIK berbeda dengan data pusat", row["id"]); continue
            sets, vals, changed = [], [], {}
            if emp_type != "Belum ditentukan" and row["employment_type"] == "Belum ditentukan":
                sets.append("employment_type=?"); vals.append(emp_type); changed["employment_type"] = [row["employment_type"], emp_type]
            for field, value in profile.items():
                if value and not row[field]:
                    if field == "nik" and conn.execute("SELECT 1 FROM employees WHERE nik=? AND id<>?", (value, row["id"])).fetchone():
                        continue
                    sets.append(f"{field}=?"); vals.append(value); changed[field] = ["", value]
            existing_site = str(row["site_name"] or "").strip()
            # Module imports may assign a site only when the central record has none.
            if site_name and not existing_site:
                sets.append("site_name=?"); vals.append(site_name); changed["site_name"] = ["", site_name]
            elif site_name and existing_site.casefold() != site_name.casefold():
                site_conflicts.append({"name": row["employee_name"], "company": row["company_name"],
                                       "existing_site": existing_site, "incoming_site": site_name})
            if sets:
                sets.append("updated_at=?"); vals.extend([now, row["id"]])
                conn.execute(f"UPDATE employees SET {', '.join(sets)} WHERE id=?", vals)
                record_history(conn, row["id"], actor, "sync_update", changed, f"Sinkron: {source}")
                updated += 1; detail(i, name, "update", "Melengkapi kolom kosong", row["id"], sorted(changed))
            else:
                unchanged += 1; detail(i, name, "unchanged", "", row["id"])
        else:
            emp_id = str(uuid.uuid4())
            fields = list(SYNC_PROFILE_FIELDS)
            if profile["nik"] and conn.execute("SELECT 1 FROM employees WHERE nik=?", (profile["nik"],)).fetchone():
                profile["nik"] = ""
            conn.execute(f"""INSERT INTO employees(id,employee_name,company_name,normalized_name,normalized_company,
                employment_type,is_active,created_at,updated_at,{','.join(fields)},site_name)
                VALUES(?,?,?,?,?,?,1,?,?,{','.join('?' * len(fields))},?)""",
                [emp_id, name, company, normalized_name, normalized_company, emp_type, now, now] + [profile[k] for k in fields] + [site_name])
            record_history(conn, emp_id, actor, "created", {k: ["", v] for k, v in {**profile, "employee_name": name, "site_name": site_name,
                           "employment_type": emp_type}.items() if v}, f"Sinkron: {source}")
            created += 1; detail(i, name, "create", "Karyawan baru", emp_id)
    return {"ok": True, "created": created, "updated": updated, "unchanged": unchanged, "skipped": skipped,
            "matched_by_nik": matched_by_nik, "matched_by_name": matched_by_name, "blacklist_held": blacklist_held,
            "conflicts": conflicts[:200], "site_conflicts": site_conflicts[:200], "notes": notes[:200],
            "conflict_total": len(conflicts), "site_conflict_total": len(site_conflicts)}


def persist_sync_conflicts(conn: dbapi.Connection, source: str, result: dict[str, Any]) -> dict[str, int]:
    """V54: simpan konflik sinkron agar tidak hilang setelah halaman dimuat ulang.
    Konflik lama dari sumber yang sama yang tidak muncul lagi otomatis ditandai selesai."""
    from app.core.files import normalize_identity  # impor tertunda (hindari impor melingkar)
    now = utc_now(); seen = set()
    entries = [(c.get("kind") or "conflict", c) for c in result.get("conflicts", [])] + \
              [("namesake", c) for c in result.get("notes", [])] + \
              [("site", {"name": c["name"], "company": c.get("company", ""), "site": c["incoming_site"],
                         "reason": f"Site berbeda: data pusat {c['existing_site']}, sumber {c['incoming_site']}", **c})
               for c in result.get("site_conflicts", [])]
    for kind, c in entries:
        key = f"{kind}|{normalize_identity(c.get('name', ''))}|{normalize_identity(c.get('site', '') or '')}"
        seen.add(key)
        existing = conn.execute("SELECT id, status FROM sync_conflicts WHERE source=? AND key=?", (source, key)).fetchone()
        if existing:
            reopen = existing["status"] == "resolved"  # yang "diabaikan" tetap diabaikan
            conn.execute("UPDATE sync_conflicts SET reason=?, detail_json=?, last_seen=?" + (", status='open', resolved_at='', resolved_by=''" if reopen else "") +
                         " WHERE id=?", (c.get("reason", ""), json.dumps(c, ensure_ascii=False, default=str), now, existing["id"]))
        else:
            conn.execute("""INSERT INTO sync_conflicts(id,source,kind,key,name,company,site,reason,detail_json,first_seen,last_seen)
                VALUES(?,?,?,?,?,?,?,?,?,?,?)""", (str(uuid.uuid4()), source, kind, key, c.get("name", ""), c.get("company", ""),
                c.get("site", "") or "", c.get("reason", ""), json.dumps(c, ensure_ascii=False, default=str), now, now))
    auto = 0
    for r in conn.execute("SELECT id, key FROM sync_conflicts WHERE source=? AND status='open'", (source,)).fetchall():
        if r["key"] not in seen:
            conn.execute("UPDATE sync_conflicts SET status='resolved', resolved_at=?, resolved_by='sistem', note='Tidak muncul lagi pada sinkron terakhir' WHERE id=?", (now, r["id"]))
            auto += 1
    open_n = conn.execute("SELECT COUNT(*) FROM sync_conflicts WHERE status='open'").fetchone()[0]
    return {"open": open_n, "auto_resolved": auto}


def _sync_audit(conn: dbapi.Connection, actor: dict[str, Any] | None, source: str, result: dict[str, Any]) -> None:
    write_audit(conn, actor, "employees_synced", {"source": source, **{k: result.get(k, 0) for k in
                ("created", "updated", "unchanged", "skipped", "blacklist_held", "conflict_total", "site_conflict_total")}})
