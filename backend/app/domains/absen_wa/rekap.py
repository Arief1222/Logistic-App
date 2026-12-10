"""2.0.2 — Rekap Permintaan dari extension WA Tools (dan unggahan di dashboard).

Dua jenis data:

* **permintaan teks** — pesan grup WhatsApp yang berisi permintaan PHL/MP ("mohon dibantu 5 PHL besok shift pagi
  project X"). Diurai di extension (atau di dashboard saat menempel teks) lalu dikirim ke sini; server menyimpan
  hasil urai + teks aslinya, dan admin memberi status (baru → diproses → selesai / abaikan).
* **tabel kuota dari gambar** — gambar tabel kuota per gateway/vendor/hari. Gambar dibaca PaddleOCR di server
  (:func:`app.core.ocr.read_words`), tabelnya diurai parser JS yang sama di extension/dashboard, lalu hasil urai
  (gateway → blok shift → baris vendor → angka per hari) disimpan di sini.

Modul ini murni (tanpa FastAPI) supaya bisa diuji sendiri.
"""
from __future__ import annotations

import hashlib
import json
import re
from datetime import datetime, timedelta, timezone
from typing import Any

from app.core import dbcompat as dbapi

STATUSES = ("baru", "diproses", "selesai", "abaikan")
SHIFTS = ("", "Pagi", "Siang", "Sore", "Malam")
DAYS = ("senin", "selasa", "rabu", "kamis", "jumat", "sabtu", "minggu")
MAX_ITEMS_PER_SYNC = 500
MAX_TABLES_PER_SYNC = 50
MAX_TEXT = 4000
MAX_SHORT = 200
RE_DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
RE_JAM = re.compile(r"^\d{2}\.\d{2}-\d{2}\.\d{2}$")


class RekapError(Exception):
    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.status = status


def _iso(dt: datetime | None = None) -> str:
    return (dt or datetime.now(timezone.utc)).astimezone(timezone.utc).replace(microsecond=0).isoformat()


def _clean(v: Any, limit: int = MAX_SHORT) -> str:
    return re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", " ", str(v if v is not None else "")).strip()[:limit]


def _iso_or_blank(v: Any) -> str:
    s = _clean(v, 40)
    if not s:
        return ""
    try:
        dt = datetime.fromisoformat(s.replace("Z", "+00:00"))
    except ValueError:
        return ""
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return _iso(dt)


def init_tables(conn: dbapi.Connection) -> None:
    conn.execute("""CREATE TABLE IF NOT EXISTS wa_rekap_requests (
        id TEXT PRIMARY KEY, chat TEXT NOT NULL DEFAULT '', pengirim TEXT NOT NULL DEFAULT '', waktu_kirim TEXT NOT NULL DEFAULT '',
        tanggal TEXT NOT NULL, tanggal_eksplisit INTEGER NOT NULL DEFAULT 0, shift TEXT NOT NULL DEFAULT '', jam TEXT NOT NULL DEFAULT '',
        qty INTEGER, jenis TEXT NOT NULL DEFAULT '', project TEXT NOT NULL DEFAULT '', mentions_json TEXT NOT NULL DEFAULT '[]',
        via_gambar INTEGER NOT NULL DEFAULT 0, teks TEXT NOT NULL DEFAULT '', sumber TEXT NOT NULL DEFAULT 'extension',
        site TEXT NOT NULL DEFAULT '', key_id TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'baru',
        catatan TEXT NOT NULL DEFAULT '', updated_by TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL DEFAULT '',
        received_at TEXT NOT NULL)""")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_wa_rekap_req_tanggal ON wa_rekap_requests(tanggal)")
    conn.execute("""CREATE TABLE IF NOT EXISTS wa_rekap_tables (
        id TEXT PRIMARY KEY, chat TEXT NOT NULL DEFAULT '', msg_date TEXT NOT NULL DEFAULT '', table_json TEXT NOT NULL,
        rows_count INTEGER NOT NULL DEFAULT 0, gateways TEXT NOT NULL DEFAULT '', sumber TEXT NOT NULL DEFAULT 'extension',
        site TEXT NOT NULL DEFAULT '', key_id TEXT NOT NULL DEFAULT '', uploaded_by TEXT NOT NULL DEFAULT '',
        received_at TEXT NOT NULL)""")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_wa_rekap_tables_date ON wa_rekap_tables(msg_date)")
    # Status extension terakhir (detak dari extension tiap ±1 menit) untuk tab Ringkasan di dashboard.
    conn.execute("ALTER TABLE wa_ext_keys ADD COLUMN IF NOT EXISTS status_json TEXT NOT NULL DEFAULT ''")
    conn.execute("ALTER TABLE wa_ext_keys ADD COLUMN IF NOT EXISTS status_at TEXT NOT NULL DEFAULT ''")


# ---------------------------------------------------------------------------
# Permintaan teks
# ---------------------------------------------------------------------------
def request_id(chat: str, waktu: str, teks: str) -> str:
    """ID stabil: kiriman ulang pesan yang sama (extension dibuka ulang, sinkron ulang) tidak menggandakan data."""
    base = f"{chat}|{waktu}|{re.sub(r'\s+', ' ', teks).strip()[:200]}"
    return hashlib.sha256(base.encode("utf-8")).hexdigest()[:32]


def clean_request(src: Any) -> dict[str, Any] | None:
    if not isinstance(src, dict):
        return None
    teks = _clean(src.get("teks"), MAX_TEXT)
    tanggal = _clean(src.get("tanggal"), 10)
    if not teks or not RE_DATE.match(tanggal):
        return None
    shift = _clean(src.get("shift"), 10).capitalize()
    jam = _clean(src.get("jam"), 20)
    qty = src.get("qty")
    try:
        qty = None if qty is None or qty == "" else max(0, min(10_000, int(qty)))
    except (TypeError, ValueError):
        qty = None
    jenis = _clean(src.get("jenis"), 10).upper()
    mentions = src.get("mentions") if isinstance(src.get("mentions"), list) else []
    waktu = _iso_or_blank(src.get("waktuKirim") or src.get("waktu_kirim"))
    chat = _clean(src.get("chat"), 120)
    return {
        "id": request_id(chat, waktu, teks),
        "chat": chat,
        "pengirim": _clean(src.get("pengirim"), 120),
        "waktu_kirim": waktu,
        "tanggal": tanggal,
        "tanggal_eksplisit": 1 if src.get("tanggalEksplisit") or src.get("tanggal_eksplisit") else 0,
        "shift": shift if shift in SHIFTS else "",
        "jam": jam if RE_JAM.match(jam) else "",
        "qty": qty,
        "jenis": jenis if jenis in ("PHL", "MP", "OS") else "",
        "project": _clean(src.get("project"), 80),
        "mentions_json": json.dumps([_clean(m, 60) for m in mentions[:20]], ensure_ascii=False),
        "via_gambar": 1 if src.get("viaGambar") or src.get("via_gambar") else 0,
        "teks": teks,
    }


def upsert_requests(conn: dbapi.Connection, items: Any, *, site: str = "", key_id: str = "", sumber: str = "extension") -> dict[str, int]:
    """Simpan permintaan teks. Yang sudah ada: hasil urai diperbarui, status & catatan admin TIDAK ditimpa."""
    if not isinstance(items, list):
        raise RekapError("Format data permintaan tidak valid.")
    if len(items) > MAX_ITEMS_PER_SYNC:
        raise RekapError(f"Maksimal {MAX_ITEMS_PER_SYNC} permintaan per kiriman.", 413)
    created = updated = skipped = 0
    now = _iso()
    for src in items:
        r = clean_request(src)
        if r is None:
            skipped += 1
            continue
        old = conn.execute("SELECT id FROM wa_rekap_requests WHERE id=?", (r["id"],)).fetchone()
        if old:
            conn.execute("""UPDATE wa_rekap_requests SET pengirim=?, tanggal=?, tanggal_eksplisit=?, shift=?, jam=?, qty=?, jenis=?,
                            project=?, mentions_json=?, via_gambar=? WHERE id=?""",
                         (r["pengirim"], r["tanggal"], r["tanggal_eksplisit"], r["shift"], r["jam"], r["qty"], r["jenis"],
                          r["project"], r["mentions_json"], r["via_gambar"], r["id"]))
            updated += 1
        else:
            conn.execute("""INSERT INTO wa_rekap_requests(id, chat, pengirim, waktu_kirim, tanggal, tanggal_eksplisit, shift, jam, qty,
                            jenis, project, mentions_json, via_gambar, teks, sumber, site, key_id, received_at)
                            VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                         (r["id"], r["chat"], r["pengirim"], r["waktu_kirim"], r["tanggal"], r["tanggal_eksplisit"], r["shift"], r["jam"],
                          r["qty"], r["jenis"], r["project"], r["mentions_json"], r["via_gambar"], r["teks"], sumber, site, key_id, now))
            created += 1
    return {"created": created, "updated": updated, "skipped": skipped}


def set_status(conn: dbapi.Connection, ids: Any, status: str, catatan: str | None, username: str,
               sites: list[str] | None) -> int:
    if status not in STATUSES:
        raise RekapError("Status tidak valid (baru / diproses / selesai / abaikan).")
    ids = [str(i) for i in (ids if isinstance(ids, list) else []) if re.fullmatch(r"[0-9a-f]{32}", str(i))][:500]
    if not ids:
        raise RekapError("Pilih permintaan dulu.")
    sc, sp = site_clause(sites, "site")
    n = 0
    for rid in ids:
        if catatan is None:
            cur = conn.execute(f"UPDATE wa_rekap_requests SET status=?, updated_by=?, updated_at=? WHERE id=?{sc}",
                               (status, username, _iso(), rid, *sp))
        else:
            cur = conn.execute(f"UPDATE wa_rekap_requests SET status=?, catatan=?, updated_by=?, updated_at=? WHERE id=?{sc}",
                               (status, _clean(catatan, 300), username, _iso(), rid, *sp))
        n += max(0, getattr(cur, "rowcount", 0) or 0)
    return n


def delete_requests(conn: dbapi.Connection, ids: Any, sites: list[str] | None) -> int:
    ids = [str(i) for i in (ids if isinstance(ids, list) else []) if re.fullmatch(r"[0-9a-f]{32}", str(i))][:500]
    sc, sp = site_clause(sites, "site")
    n = 0
    for rid in ids:
        cur = conn.execute(f"DELETE FROM wa_rekap_requests WHERE id=?{sc}", (rid, *sp))
        n += max(0, getattr(cur, "rowcount", 0) or 0)
    return n


# ---------------------------------------------------------------------------
# Tabel kuota (hasil urai gambar)
# ---------------------------------------------------------------------------
def _clean_vals(v: Any) -> dict[str, int]:
    out: dict[str, int] = {}
    if isinstance(v, dict):
        for d in DAYS:
            if d in v:
                try:
                    out[d] = max(0, min(100_000, int(v[d])))
                except (TypeError, ValueError):
                    pass
    return out


def clean_table(src: Any) -> dict[str, Any] | None:
    """Bentuk baku tabel kuota: {gateways:[{name, blocks:[{shift, rows:[{vendor, shift, vals, fixed}], totals, mismatch}]}], grand}."""
    if not isinstance(src, dict):
        return None
    gws = []
    for g in (src.get("gateways") or [])[:30]:
        if not isinstance(g, dict):
            continue
        blocks = []
        for b in (g.get("blocks") or [])[:30]:
            if not isinstance(b, dict):
                continue
            rows = []
            for r in (b.get("rows") or [])[:60]:
                if not isinstance(r, dict):
                    continue
                fixed = r.get("fixed") if isinstance(r.get("fixed"), dict) else {}
                rows.append({"vendor": _clean(r.get("vendor"), 40).upper(), "shift": _clean(r.get("shift"), 20),
                             "vals": _clean_vals(r.get("vals")), "fixed": {d: True for d in DAYS if fixed.get(d)}})
            if not rows:
                continue
            mism = [d for d in (b.get("mismatch") or []) if d in DAYS]
            blocks.append({"shift": _clean(b.get("shift"), 20), "rows": rows,
                           "totals": _clean_vals(b.get("totals")) if b.get("totals") else None, "mismatch": mism})
        name = re.sub(r"[^A-Z0-9]", "", _clean(g.get("name"), 30).upper())
        if name and blocks:
            gws.append({"name": name, "blocks": blocks})
    if not gws:
        return None
    return {"gateways": gws, "grand": _clean_vals(src.get("grand")) if src.get("grand") else None}


def upsert_tables(conn: dbapi.Connection, tables: Any, *, site: str = "", key_id: str = "", sumber: str = "extension",
                  username: str = "") -> dict[str, int]:
    if not isinstance(tables, list):
        raise RekapError("Format tabel kuota tidak valid.")
    if len(tables) > MAX_TABLES_PER_SYNC:
        raise RekapError(f"Maksimal {MAX_TABLES_PER_SYNC} tabel per kiriman.", 413)
    created = updated = skipped = 0
    for src in tables:
        if not isinstance(src, dict):
            skipped += 1
            continue
        table = clean_table(src.get("table"))
        msg_date = _iso_or_blank(src.get("msgDate") or src.get("msg_date"))
        if table is None or not msg_date:
            skipped += 1
            continue
        chat = _clean(src.get("chat"), 120)
        tj = json.dumps(table, ensure_ascii=False, sort_keys=True)
        tid = _clean(src.get("id"), 64)
        tid = tid if re.fullmatch(r"[0-9a-f]{32}", tid) else hashlib.sha256(f"{chat}|{msg_date}|{tj}".encode()).hexdigest()[:32]
        n_rows = sum(len(b["rows"]) for g in table["gateways"] for b in g["blocks"])
        gws = ",".join(g["name"] for g in table["gateways"])
        if conn.execute("SELECT id FROM wa_rekap_tables WHERE id=?", (tid,)).fetchone():
            conn.execute("UPDATE wa_rekap_tables SET table_json=?, rows_count=?, gateways=? WHERE id=?", (tj, n_rows, gws, tid))
            updated += 1
        else:
            conn.execute("""INSERT INTO wa_rekap_tables(id, chat, msg_date, table_json, rows_count, gateways, sumber, site, key_id,
                            uploaded_by, received_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)""",
                         (tid, chat, msg_date, tj, n_rows, gws, sumber, site, key_id, username, _iso()))
            created += 1
    return {"created": created, "updated": updated, "skipped": skipped}


def delete_tables(conn: dbapi.Connection, ids: Any, sites: list[str] | None) -> int:
    ids = [str(i) for i in (ids if isinstance(ids, list) else []) if re.fullmatch(r"[0-9a-f]{32}", str(i))][:100]
    sc, sp = site_clause(sites, "site")
    n = 0
    for tid in ids:
        cur = conn.execute(f"DELETE FROM wa_rekap_tables WHERE id=?{sc}", (tid, *sp))
        n += max(0, getattr(cur, "rowcount", 0) or 0)
    return n


# ---------------------------------------------------------------------------
# Daftar untuk dashboard
# ---------------------------------------------------------------------------
def site_clause(sites: list[str] | None, col: str) -> tuple[str, list[Any]]:
    if sites is None:
        return "", []
    if not sites:
        return f" AND {col}=''", []
    return f" AND ({col}='' OR lower({col}) IN ({','.join('?' * len(sites))}))", list(sites)


def public_request(r: Any) -> dict[str, Any]:
    try:
        mentions = json.loads(r["mentions_json"] or "[]")
    except ValueError:
        mentions = []
    return {"id": r["id"], "chat": r["chat"], "pengirim": r["pengirim"], "waktuKirim": r["waktu_kirim"], "tanggal": r["tanggal"],
            "tanggalEksplisit": bool(r["tanggal_eksplisit"]), "shift": r["shift"], "jam": r["jam"], "qty": r["qty"],
            "jenis": r["jenis"], "project": r["project"], "mentions": mentions, "viaGambar": bool(r["via_gambar"]),
            "teks": r["teks"], "sumber": r["sumber"], "site": r["site"], "status": r["status"], "catatan": r["catatan"],
            "updated_by": r["updated_by"], "updated_at": r["updated_at"], "received_at": r["received_at"]}


def public_table(r: Any) -> dict[str, Any]:
    try:
        table = json.loads(r["table_json"])
    except ValueError:
        table = {"gateways": [], "grand": None}
    return {"id": r["id"], "chat": r["chat"], "msgDate": r["msg_date"], "table": table, "rows": r["rows_count"],
            "gateways": [g for g in (r["gateways"] or "").split(",") if g], "sumber": r["sumber"], "site": r["site"],
            "uploaded_by": r["uploaded_by"], "received_at": r["received_at"]}


def list_rekap(conn: dbapi.Connection, sites: list[str] | None, *, date_from: str = "", date_to: str = "", chat: str = "",
               status: str = "", q: str = "", limit: int = 1000) -> dict[str, Any]:
    for v in (date_from, date_to):
        if v and not RE_DATE.match(v):
            raise RekapError("Format tanggal harus YYYY-MM-DD.")
    if status and status not in STATUSES:
        raise RekapError("Status tidak valid.")
    sc, sp = site_clause(sites, "site")
    where, params = f"WHERE 1=1{sc}", list(sp)
    if date_from:
        where += " AND tanggal>=?"; params.append(date_from)
    if date_to:
        where += " AND tanggal<=?"; params.append(date_to)
    if chat:
        where += " AND chat=?"; params.append(chat)
    if status:
        where += " AND status=?"; params.append(status)
    if q:
        where += " AND (lower(teks) LIKE ? OR lower(project) LIKE ? OR lower(pengirim) LIKE ?)"
        like = f"%{q.lower()}%"; params += [like, like, like]
    limit = max(1, min(int(limit or 1000), 5000))
    rows = conn.execute(f"SELECT * FROM wa_rekap_requests {where} ORDER BY tanggal DESC, waktu_kirim DESC LIMIT ?", (*params, limit)).fetchall()
    total = conn.execute(f"SELECT COUNT(*) FROM wa_rekap_requests {where}", params).fetchone()[0]
    by_status = {r["status"]: r["n"] for r in conn.execute(f"SELECT status, COUNT(*) AS n FROM wa_rekap_requests {where} GROUP BY status", params)}
    chats = [r["chat"] for r in conn.execute(f"SELECT DISTINCT chat FROM wa_rekap_requests WHERE chat<>''{sc} ORDER BY chat", sp)]
    # Tabel kuota: tanggal pesan dalam rentang (± 7 hari, karena tabel mingguan dikirim sebelum minggunya mulai).
    tw, tp = f"WHERE 1=1{sc}", list(sp)
    if date_from:
        tw += " AND msg_date>=?"; tp.append(_iso(datetime.fromisoformat(date_from).replace(tzinfo=timezone.utc) - timedelta(days=7)))
    if date_to:
        tw += " AND msg_date<=?"; tp.append(_iso(datetime.fromisoformat(date_to).replace(tzinfo=timezone.utc) + timedelta(days=1)))
    if chat:
        tw += " AND chat=?"; tp.append(chat)
    tables = conn.execute(f"SELECT * FROM wa_rekap_tables {tw} ORDER BY msg_date DESC LIMIT 200", tp).fetchall()
    for r in conn.execute(f"SELECT DISTINCT chat FROM wa_rekap_tables WHERE chat<>''{sc}", sp):
        if r["chat"] not in chats:
            chats.append(r["chat"])
    return {"items": [public_request(r) for r in rows], "total": total, "truncated": total > len(rows),
            "by_status": by_status, "chats": sorted(chats), "tables": [public_table(r) for r in tables]}


def purge_older_than(conn: dbapi.Connection, days: int) -> int:
    cutoff = _iso(datetime.now(timezone.utc) - timedelta(days=days))
    a = conn.execute("DELETE FROM wa_rekap_requests WHERE received_at<?", (cutoff,))
    b = conn.execute("DELETE FROM wa_rekap_tables WHERE received_at<?", (cutoff,))
    return (getattr(a, "rowcount", 0) or 0) + (getattr(b, "rowcount", 0) or 0)


# ---------------------------------------------------------------------------
# Status extension (detak)
# ---------------------------------------------------------------------------
HEARTBEAT_FIELDS = {
    "version": 20, "group": 120, "active_chat": 120, "wa_state": 20, "monitoring": 20, "backend_state": 20, "last_error": 300,
}
HEARTBEAT_NUMS = ("pending", "rejected", "sent_session", "photos", "texts", "documents", "others", "photos_failed",
                  "rekap_items", "rekap_tables")


def save_heartbeat(conn: dbapi.Connection, key_id: str, src: Any) -> dict[str, Any]:
    if not isinstance(src, dict):
        raise RekapError("Format status extension tidak valid.")
    st: dict[str, Any] = {k: _clean(src.get(k), n) for k, n in HEARTBEAT_FIELDS.items()}
    for k in HEARTBEAT_NUMS:
        try:
            st[k] = max(0, min(10**9, int(src.get(k) or 0)))
        except (TypeError, ValueError):
            st[k] = 0
    st["features"] = [f for f in (src.get("features") or []) if f in ("monitor", "rekap")][:4]
    st["last_success_at"] = _iso_or_blank(src.get("last_success_at"))
    conn.execute("UPDATE wa_ext_keys SET status_json=?, status_at=? WHERE id=?", (json.dumps(st, ensure_ascii=False), _iso(), key_id))
    return st


def list_extensions(conn: dbapi.Connection, sites: list[str] | None) -> list[dict[str, Any]]:
    """Kunci extension aktif + status terakhir yang dilaporkan extension (tanpa rahasia)."""
    sc, sp = site_clause(sites, "site")
    out = []
    for r in conn.execute(f"SELECT * FROM wa_ext_keys WHERE revoked_at=''{sc} ORDER BY name", sp):
        try:
            st = json.loads(r["status_json"] or "{}") or {}
        except ValueError:
            st = {}
        out.append({"id": r["id"], "name": r["name"], "site": r["site"], "prefix": r["prefix"], "last_used_at": r["last_used_at"],
                    "last_group": r["last_group"], "status": st, "status_at": r["status_at"]})
    return out
