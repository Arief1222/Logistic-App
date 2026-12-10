"""V63 — Rekap Permintaan: jumlah permintaan PHL/MP yang dikirim extension WhatsApp (menu "Rekap Permintaan").

Sumber data = extension Absen WA (kunci extension yang sama, header ``X-Extension-Key``):

* permintaan dari chat (teks/caption) yang dikenali parser extension: project, tanggal tujuan, shift/jam, jumlah, jenis;
* tabel kuota dari gambar yang dibaca PaddleOCR di browser: gateway × shift × vendor × tanggal → jumlah.

Tabel:

* ``rekap_requests``      — satu baris per pesan permintaan (unik per kunci + ``client_id`` dari extension → kirim ulang = perbarui).
* ``rekap_quota_images``  — satu baris per gambar tabel kuota (unik per kunci + ``client_id``).
* ``rekap_quota_rows``    — isi tabel kuota (diganti seluruhnya setiap gambar yang sama dikirim ulang).

Modul ini murni (tanpa FastAPI) supaya bisa diuji langsung.
"""
from __future__ import annotations

import json
import re
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

from app.core import dbcompat as dbapi

MAX_ITEMS = 500
MAX_KUOTA = 100
MAX_ROWS_PER_IMAGE = 2000
MAX_TEXT = 2000
MAX_SHORT = 160
DATE_RE = re.compile(r"\d{4}-\d{2}-\d{2}")
CLIENT_ID_RE = re.compile(r"[A-Za-z0-9_\-:.|]{1,80}")
DAYS = ("senin", "selasa", "rabu", "kamis", "jumat", "sabtu", "minggu")


class RekapError(Exception):
    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.status = status


def _iso(dt: datetime | None = None) -> str:
    return (dt or datetime.now(timezone.utc)).isoformat()


def init_tables(conn: dbapi.Connection) -> None:
    conn.execute("""CREATE TABLE IF NOT EXISTS rekap_requests (
        id TEXT PRIMARY KEY, client_id TEXT NOT NULL, key_id TEXT NOT NULL, site TEXT NOT NULL DEFAULT '',
        chat TEXT NOT NULL DEFAULT '', sender TEXT NOT NULL DEFAULT '', sent_at TEXT NOT NULL DEFAULT '',
        tanggal TEXT NOT NULL, tanggal_eksplisit INTEGER NOT NULL DEFAULT 0, shift TEXT NOT NULL DEFAULT '',
        jam TEXT NOT NULL DEFAULT '', qty INTEGER, jenis TEXT NOT NULL DEFAULT '', project TEXT NOT NULL DEFAULT '',
        via_gambar INTEGER NOT NULL DEFAULT 0, mentions_json TEXT NOT NULL DEFAULT '[]', teks TEXT NOT NULL DEFAULT '',
        hidden INTEGER NOT NULL DEFAULT 0, received_at TEXT NOT NULL, updated_at TEXT NOT NULL,
        UNIQUE(key_id, client_id))""")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_rekap_requests_tanggal ON rekap_requests(tanggal)")
    conn.execute("""CREATE TABLE IF NOT EXISTS rekap_quota_images (
        id TEXT PRIMARY KEY, client_id TEXT NOT NULL, key_id TEXT NOT NULL, site TEXT NOT NULL DEFAULT '',
        chat TEXT NOT NULL DEFAULT '', msg_date TEXT NOT NULL DEFAULT '', row_count INTEGER NOT NULL DEFAULT 0,
        hidden INTEGER NOT NULL DEFAULT 0, received_at TEXT NOT NULL, updated_at TEXT NOT NULL,
        UNIQUE(key_id, client_id))""")
    conn.execute("""CREATE TABLE IF NOT EXISTS rekap_quota_rows (
        id TEXT PRIMARY KEY, image_id TEXT NOT NULL, gateway TEXT NOT NULL, shift TEXT NOT NULL DEFAULT '',
        vendor TEXT NOT NULL, hari TEXT NOT NULL DEFAULT '', tanggal TEXT NOT NULL, jumlah INTEGER NOT NULL,
        dikoreksi INTEGER NOT NULL DEFAULT 0, cocok_total INTEGER NOT NULL DEFAULT 1)""")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_rekap_quota_rows_tanggal ON rekap_quota_rows(tanggal)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_rekap_quota_rows_image ON rekap_quota_rows(image_id)")


# ---------------------------------------------------------------------------
# Validasi masukan dari extension
# ---------------------------------------------------------------------------
def _clean(v: Any, limit: int = MAX_SHORT) -> str:
    if v is None:
        return ""
    if not isinstance(v, (str, int, float)):
        raise RekapError("Isian teks tidak valid.")
    return re.sub(r"[\x00-\x08\x0b-\x1f\x7f]", " ", str(v)).strip()[:limit]


def _date(v: Any, field: str, required: bool = True) -> str:
    s = _clean(v, 10)
    if not s and not required:
        return ""
    if not DATE_RE.fullmatch(s):
        raise RekapError(f"{field} harus berformat YYYY-MM-DD.")
    try:
        datetime.strptime(s, "%Y-%m-%d")
    except ValueError:
        raise RekapError(f"{field} bukan tanggal yang valid.")
    return s


def _ts(v: Any) -> str:
    """Waktu ISO dari extension (boleh kosong). Disimpan apa adanya bila bisa dibaca, selain itu dikosongkan."""
    s = _clean(v, 40)
    if not s:
        return ""
    try:
        dt = datetime.fromisoformat(s.replace("Z", "+00:00"))
    except ValueError:
        return ""
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc).isoformat()


def _client_id(v: Any) -> str:
    s = _clean(v, 80)
    if not CLIENT_ID_RE.fullmatch(s):
        raise RekapError("id rekap tidak valid.")
    return s


def _int(v: Any, field: str, lo: int = 0, hi: int = 100000, allow_none: bool = False) -> int | None:
    if v is None or v == "":
        if allow_none:
            return None
        raise RekapError(f"{field} wajib diisi.")
    if isinstance(v, bool) or not isinstance(v, (int, float, str)):
        raise RekapError(f"{field} harus angka.")
    try:
        n = int(float(v))
    except (TypeError, ValueError):
        raise RekapError(f"{field} harus angka.")
    if n < lo or n > hi:
        raise RekapError(f"{field} di luar batas wajar ({lo}–{hi}).")
    return n


def parse_item(raw: Any) -> dict[str, Any]:
    if not isinstance(raw, dict):
        raise RekapError("Format permintaan tidak valid.")
    mentions = raw.get("mentions") or []
    if not isinstance(mentions, list):
        mentions = []
    return {
        "client_id": _client_id(raw.get("id")),
        "chat": _clean(raw.get("chat")),
        "sender": _clean(raw.get("pengirim")),
        "sent_at": _ts(raw.get("waktuKirim")),
        "tanggal": _date(raw.get("tanggal"), "tanggal"),
        "tanggal_eksplisit": 1 if raw.get("tanggalEksplisit") else 0,
        "shift": _clean(raw.get("shift"), 20),
        "jam": _clean(raw.get("jam"), 20),
        "qty": _int(raw.get("qty"), "jumlah", 0, 10000, allow_none=True),
        "jenis": _clean(raw.get("jenis"), 20).upper(),
        "project": _clean(raw.get("project"), 120),
        "via_gambar": 1 if raw.get("viaGambar") else 0,
        "mentions_json": json.dumps([_clean(m, 80) for m in mentions[:10] if isinstance(m, (str, int, float))], ensure_ascii=False),
        "teks": _clean(raw.get("teks"), MAX_TEXT),
    }


def parse_kuota(raw: Any) -> dict[str, Any]:
    if not isinstance(raw, dict):
        raise RekapError("Format tabel kuota tidak valid.")
    rows_in = raw.get("rows")
    if not isinstance(rows_in, list):
        raise RekapError("Isi tabel kuota (rows) wajib berupa daftar.")
    if len(rows_in) > MAX_ROWS_PER_IMAGE:
        raise RekapError(f"Tabel kuota terlalu besar (maks {MAX_ROWS_PER_IMAGE} baris).", 413)
    rows = []
    for r in rows_in:
        if not isinstance(r, dict):
            raise RekapError("Baris tabel kuota tidak valid.")
        gateway = _clean(r.get("gateway"), 40).upper()
        vendor = _clean(r.get("vendor"), 40).upper() or "?"
        if not gateway:
            raise RekapError("Nama gateway kosong di tabel kuota.")
        hari = _clean(r.get("hari"), 10).lower()
        rows.append({
            "gateway": gateway, "vendor": vendor, "shift": _clean(r.get("shift"), 20),
            "hari": hari if hari in DAYS else "", "tanggal": _date(r.get("tanggal"), "tanggal kuota"),
            "jumlah": _int(r.get("jumlah"), "jumlah kuota", 0, 10000),
            "dikoreksi": 1 if r.get("dikoreksi") else 0, "cocok_total": 0 if r.get("cocokTotal") is False else 1,
        })
    return {"client_id": _client_id(raw.get("id")), "chat": _clean(raw.get("chat")), "msg_date": _ts(raw.get("msgDate")), "rows": rows}


def parse_payload(body: Any) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    if not isinstance(body, dict):
        raise RekapError("Isi kiriman harus objek JSON {items, kuota}.")
    items_in, kuota_in = body.get("items") or [], body.get("kuota") or []
    if not isinstance(items_in, list) or not isinstance(kuota_in, list):
        raise RekapError("items dan kuota harus berupa daftar.")
    if len(items_in) > MAX_ITEMS or len(kuota_in) > MAX_KUOTA:
        raise RekapError(f"Terlalu banyak data dalam satu kiriman (maks {MAX_ITEMS} permintaan / {MAX_KUOTA} gambar).", 413)
    return [parse_item(i) for i in items_in], [parse_kuota(k) for k in kuota_in]


# ---------------------------------------------------------------------------
# Simpan
# ---------------------------------------------------------------------------
_ITEM_COLS = ("chat", "sender", "sent_at", "tanggal", "tanggal_eksplisit", "shift", "jam", "qty", "jenis", "project", "via_gambar",
              "mentions_json", "teks")


def ingest(conn: dbapi.Connection, key_row: Any, items: list[dict[str, Any]], kuota: list[dict[str, Any]]) -> dict[str, int]:
    now = _iso()
    key_id, site = key_row["id"], key_row["site"] or ""
    out = {"items_created": 0, "items_updated": 0, "kuota_created": 0, "kuota_updated": 0, "kuota_rows": 0}
    for it in items:
        old = conn.execute("SELECT id FROM rekap_requests WHERE key_id=? AND client_id=?", (key_id, it["client_id"])).fetchone()
        vals = [it[c] for c in _ITEM_COLS]
        if old:
            conn.execute(f"UPDATE rekap_requests SET {', '.join(c + '=?' for c in _ITEM_COLS)}, site=?, updated_at=? WHERE id=?",
                         (*vals, site, now, old["id"]))
            out["items_updated"] += 1
        else:
            conn.execute(f"INSERT INTO rekap_requests(id, client_id, key_id, site, {', '.join(_ITEM_COLS)}, received_at, updated_at) "
                         f"VALUES({','.join('?' * (len(_ITEM_COLS) + 6))})",
                         (uuid.uuid4().hex, it["client_id"], key_id, site, *vals, now, now))
            out["items_created"] += 1
    for k in kuota:
        old = conn.execute("SELECT id FROM rekap_quota_images WHERE key_id=? AND client_id=?", (key_id, k["client_id"])).fetchone()
        if old:
            image_id = old["id"]
            conn.execute("UPDATE rekap_quota_images SET chat=?, msg_date=?, row_count=?, site=?, updated_at=? WHERE id=?",
                         (k["chat"], k["msg_date"], len(k["rows"]), site, now, image_id))
            conn.execute("DELETE FROM rekap_quota_rows WHERE image_id=?", (image_id,))
            out["kuota_updated"] += 1
        else:
            image_id = uuid.uuid4().hex
            conn.execute("INSERT INTO rekap_quota_images(id, client_id, key_id, site, chat, msg_date, row_count, received_at, updated_at) "
                         "VALUES(?,?,?,?,?,?,?,?,?)", (image_id, k["client_id"], key_id, site, k["chat"], k["msg_date"], len(k["rows"]), now, now))
            out["kuota_created"] += 1
        for r in k["rows"]:
            conn.execute("INSERT INTO rekap_quota_rows(id, image_id, gateway, shift, vendor, hari, tanggal, jumlah, dikoreksi, cocok_total) "
                         "VALUES(?,?,?,?,?,?,?,?,?,?)", (uuid.uuid4().hex, image_id, r["gateway"], r["shift"], r["vendor"], r["hari"],
                                                       r["tanggal"], r["jumlah"], r["dikoreksi"], r["cocok_total"]))
            out["kuota_rows"] += 1
    if items or kuota:
        conn.execute("UPDATE wa_ext_keys SET last_used_at=? WHERE id=?", (now, key_id))
    return out


# ---------------------------------------------------------------------------
# Baca untuk dashboard
# ---------------------------------------------------------------------------
def _site_clause(sites: list[str] | None, col: str) -> tuple[str, list[Any]]:
    if sites is None:
        return "", []
    if not sites:
        return f" AND {col}=''", []
    return f" AND ({col}='' OR lower({col}) IN ({','.join('?' * len(sites))}))", list(sites)


def is_intro(r: dict[str, Any]) -> bool:
    """Caption gambar tanpa jumlah/jam = pengantar tabel (isinya dibaca dari gambar), sama seperti rekap di extension."""
    return bool(r.get("via_gambar")) and r.get("qty") is None and not r.get("jam")


def _slot(r: dict[str, Any]) -> str:
    if r.get("jam"):
        return str(r["jam"]).replace("-", " - ")
    return r.get("shift") or "tanpa jam"


def _title(s: str) -> str:
    return re.sub(r"\b([a-z])", lambda m: m.group(1).upper(), s.lower()) if s else ""


def query(conn: dbapi.Connection, sites: list[str] | None, date_from: str, date_to: str, chat: str = "", project: str = "",
          q: str = "", include_hidden: bool = False) -> dict[str, Any]:
    date_from = _date(date_from, "date_from")
    date_to = _date(date_to or date_from, "date_to")
    if date_to < date_from:
        date_from, date_to = date_to, date_from
    if (datetime.strptime(date_to, "%Y-%m-%d") - datetime.strptime(date_from, "%Y-%m-%d")).days > 92:
        raise RekapError("Rentang tanggal maksimal 3 bulan.")

    # ---- permintaan dari chat
    where, params = "WHERE r.tanggal>=? AND r.tanggal<=?", [date_from, date_to]
    if not include_hidden:
        where += " AND r.hidden=0"
    if chat:
        where += " AND r.chat=?"; params.append(chat)
    if project:
        where += " AND lower(r.project)=?"; params.append(project.casefold())
    if q:
        where += " AND (r.teks LIKE ? OR r.sender LIKE ? OR r.project LIKE ?)"; params += [f"%{q}%"] * 3
    sc, sp = _site_clause(sites, "r.site")
    rows = conn.execute(f"""SELECT r.*, k.name AS key_name FROM rekap_requests r LEFT JOIN wa_ext_keys k ON k.id=r.key_id
        {where}{sc} ORDER BY r.tanggal, r.sent_at, r.received_at LIMIT 5000""", [*params, *sp]).fetchall()
    items = []
    for r in rows:
        d = {c: r[c] for c in ("id", "chat", "sender", "sent_at", "tanggal", "shift", "jam", "qty", "jenis", "project", "teks",
                               "received_at", "updated_at", "key_name", "site")}
        d["tanggal_eksplisit"] = bool(r["tanggal_eksplisit"])
        d["via_gambar"] = bool(r["via_gambar"])
        d["hidden"] = bool(r["hidden"])
        d["mentions"] = json.loads(r["mentions_json"] or "[]")
        d["pengantar_gambar"] = is_intro(d)
        items.append(d)

    # ringkasan per tanggal → project → shift/jam (pengantar gambar & yang diabaikan tidak dihitung)
    groups: dict[tuple[str, str, str], dict[str, Any]] = {}
    for d in items:
        if d["hidden"] or d["pengantar_gambar"]:
            continue
        name = _title(d["project"]) or "Tanpa project"
        key = (d["tanggal"], name, _slot(d))
        g = groups.setdefault(key, {"tanggal": key[0], "project": key[1], "slot": key[2], "total": 0, "ada_qty": False,
                                    "pesan": 0, "tanpa_jumlah": 0, "jenis": set()})
        g["pesan"] += 1
        if d["qty"] is not None:
            g["total"] += d["qty"]; g["ada_qty"] = True
        else:
            g["tanpa_jumlah"] += 1
        if d["jenis"]:
            g["jenis"].add(d["jenis"])
    summary = []
    for key in sorted(groups):
        g = groups[key]
        g["jenis"] = sorted(g["jenis"])
        summary.append(g)

    # ---- kuota dari gambar: untuk tiap (gateway, tanggal) dipakai gambar TERBARU yang memuat tanggal itu
    kwhere, kparams = "WHERE q.tanggal>=? AND q.tanggal<=?", [date_from, date_to]
    if not include_hidden:
        kwhere += " AND i.hidden=0"
    if chat:
        kwhere += " AND i.chat=?"; kparams.append(chat)
    ksc, ksp = _site_clause(sites, "i.site")
    krows = conn.execute(f"""SELECT q.*, i.chat, i.msg_date, i.updated_at AS image_updated, i.hidden AS image_hidden
        FROM rekap_quota_rows q JOIN rekap_quota_images i ON i.id=q.image_id {kwhere}{ksc}
        ORDER BY q.tanggal, q.gateway, q.shift, q.vendor LIMIT 20000""", [*kparams, *ksp]).fetchall()
    best: dict[tuple[str, str], tuple[str, str, str]] = {}
    for r in krows:
        k = (r["gateway"], r["tanggal"])
        cand = (r["msg_date"] or "", r["image_updated"] or "", r["image_id"])
        if k not in best or cand > best[k]:
            best[k] = cand
    kuota, superseded = [], 0
    for r in krows:
        if best[(r["gateway"], r["tanggal"])][2] != r["image_id"]:
            superseded += 1
            continue
        kuota.append({"image_id": r["image_id"], "gateway": r["gateway"], "shift": r["shift"], "vendor": r["vendor"], "hari": r["hari"],
                      "tanggal": r["tanggal"], "jumlah": r["jumlah"], "dikoreksi": bool(r["dikoreksi"]),
                      "cocok_total": bool(r["cocok_total"]), "chat": r["chat"], "msg_date": r["msg_date"]})

    # ---- daftar pilihan filter & status sumber
    chats = sorted({r[0] for r in conn.execute(f"SELECT DISTINCT r.chat FROM rekap_requests r WHERE r.chat<>''{sc}", sp)} |
                   {r[0] for r in conn.execute(f"SELECT DISTINCT i.chat FROM rekap_quota_images i WHERE i.chat<>''{ksc}", ksp)})
    projects = sorted({_title(d["project"]) for d in items if d["project"]})
    images = conn.execute(f"""SELECT i.id, i.chat, i.msg_date, i.row_count, i.hidden, i.updated_at, k.name AS key_name
        FROM rekap_quota_images i LEFT JOIN wa_ext_keys k ON k.id=i.key_id
        WHERE i.id IN (SELECT DISTINCT image_id FROM rekap_quota_rows WHERE tanggal>=? AND tanggal<=?){ksc}
        ORDER BY i.msg_date DESC""", [date_from, date_to, *ksp]).fetchall()
    last = max([conn.execute(f"SELECT MAX(r.received_at) FROM rekap_requests r WHERE 1=1{sc}", sp).fetchone()[0] or "",
                conn.execute(f"SELECT MAX(i.updated_at) FROM rekap_quota_images i WHERE 1=1{ksc}", ksp).fetchone()[0] or ""])
    counted = [d for d in items if not d["hidden"] and not d["pengantar_gambar"]]
    return {
        "date_from": date_from, "date_to": date_to,
        "items": items, "summary": summary, "kuota": kuota,
        "images": [{"id": r["id"], "chat": r["chat"], "msg_date": r["msg_date"], "rows": r["row_count"], "hidden": bool(r["hidden"]),
                    "updated_at": r["updated_at"], "key_name": r["key_name"] or "",
                    "dipakai": any(k["image_id"] == r["id"] for k in kuota)} for r in images],
        "totals": {
            "orang": sum(d["qty"] or 0 for d in counted), "pesan": len(counted),
            "tanpa_jumlah": sum(1 for d in counted if d["qty"] is None),
            "kuota": sum(k["jumlah"] for k in kuota), "kuota_baris_lama": superseded,
        },
        "chats": chats, "projects": projects, "vendors": sorted({k["vendor"] for k in kuota}),
        "last_received": last,
    }


def set_hidden(conn: dbapi.Connection, kind: str, ids: list[str], hidden: bool, sites: list[str] | None) -> int:
    table = {"items": "rekap_requests", "kuota": "rekap_quota_images"}.get(kind)
    if not table:
        raise RekapError("Jenis data tidak valid.")
    sc, sp = _site_clause(sites, "site")
    n = 0
    for i in ids[:500]:
        if not re.fullmatch(r"[0-9a-f]{32}", str(i)):
            raise RekapError("Data tidak ditemukan.", 404)
        n += conn.execute(f"UPDATE {table} SET hidden=? WHERE id=?{sc}", [1 if hidden else 0, i, *sp]).rowcount
    if ids and not n:
        raise RekapError("Data tidak ditemukan.", 404)
    return n


def purge_older_than(conn: dbapi.Connection, days: int) -> int:
    """Hapus rekap yang tanggal tujuannya lebih lama dari ``days`` hari (ikut retensi Absen WA)."""
    cutoff = (datetime.now(timezone.utc) - timedelta(days=days)).strftime("%Y-%m-%d")
    n = conn.execute("DELETE FROM rekap_requests WHERE tanggal<?", (cutoff,)).rowcount
    conn.execute("DELETE FROM rekap_quota_rows WHERE tanggal<?", (cutoff,))
    n += conn.execute("DELETE FROM rekap_quota_images WHERE id NOT IN (SELECT DISTINCT image_id FROM rekap_quota_rows)").rowcount
    return n
