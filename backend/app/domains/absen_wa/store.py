"""V62 — Absen WA: penyimpanan (PostgreSQL lewat dbcompat) untuk pesan & foto dari extension WhatsApp.

Tabel:
* ``wa_ext_keys``  — kunci extension (yang disimpan hanya hash SHA-256; teks kunci tampil sekali saat dibuat).
  Kunci boleh diikat ke satu site: pesan yang dikirim dengan kunci itu hanya terlihat oleh akun site tersebut.
* ``wa_messages``  — satu baris per pesan WhatsApp (kunci unik ``message_key`` = data-id WhatsApp → anti-duplikat).
  Foto disimpan di ``DATA_DIR/absen_wa/YYYY/MM/DD/<id>.<ext>`` dengan nama acak; isi file diperiksa (bukan ekstensi).
* ``wa_links``     — foto yang sudah dimasukkan ke absensi proyek (satu foto = satu orang, satu tanggal).

Pencocokan nama memakai logika murni ``absen_wa.py``; alias ejaan dipakai bersama tab Absen OCR (``absen_ocr_aliases``).
"""
from __future__ import annotations

import hashlib
import io
import json
import re
import secrets
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable
from zoneinfo import ZoneInfo

from app.core import dbcompat as dbapi
from app.domains.absen_wa import matching as wa

KINDS = {"photo", "text", "document", "video", "audio", "other"}
DATE_SOURCES = {"exact", "separator", "estimated", "unknown"}
IMAGE_TYPES = {"JPEG": ("image/jpeg", ".jpg"), "PNG": ("image/png", ".png"), "WEBP": ("image/webp", ".webp")}
MAX_PHOTO_BYTES = 10 * 1024 * 1024
MAX_METADATA_BYTES = 64 * 1024
MAX_TEXT = 20000
MAX_SHORT = 500
PREVIEW_LIMIT = 400
LINK_LIMIT = 1000
MIN_SENT = datetime(2009, 1, 1, tzinfo=timezone.utc)


class StoreError(Exception):
    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.status = status


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _iso(dt: datetime | None = None) -> str:
    return (dt or _now()).isoformat()


def init_tables(conn: dbapi.Connection) -> None:
    conn.execute("""CREATE TABLE IF NOT EXISTS wa_ext_keys (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, key_hash TEXT NOT NULL UNIQUE, prefix TEXT NOT NULL,
        site TEXT NOT NULL DEFAULT '', created_by TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL,
        last_used_at TEXT NOT NULL DEFAULT '', last_group TEXT NOT NULL DEFAULT '', revoked_at TEXT NOT NULL DEFAULT '')""")
    conn.execute("""CREATE TABLE IF NOT EXISTS wa_messages (
        id TEXT PRIMARY KEY, message_key TEXT NOT NULL UNIQUE, wa_message_id TEXT NOT NULL, id_format TEXT NOT NULL DEFAULT 'new',
        kind TEXT NOT NULL, group_name TEXT NOT NULL DEFAULT '', chat_id TEXT NOT NULL DEFAULT '', from_me INTEGER,
        sender_id TEXT NOT NULL DEFAULT '', sender_name TEXT NOT NULL DEFAULT '', text TEXT NOT NULL DEFAULT '',
        document_name TEXT NOT NULL DEFAULT '', document_meta TEXT NOT NULL DEFAULT '', pre_plain_text TEXT NOT NULL DEFAULT '',
        time_text TEXT NOT NULL DEFAULT '', sent_at TEXT NOT NULL DEFAULT '', sent_date TEXT NOT NULL DEFAULT '',
        sent_time TEXT NOT NULL DEFAULT '', date_source TEXT NOT NULL DEFAULT 'unknown', warnings_json TEXT NOT NULL DEFAULT '[]',
        photo_file TEXT NOT NULL DEFAULT '', photo_mime TEXT NOT NULL DEFAULT '', photo_size INTEGER NOT NULL DEFAULT 0,
        photo_w INTEGER NOT NULL DEFAULT 0, photo_h INTEGER NOT NULL DEFAULT 0, photo_sha256 TEXT NOT NULL DEFAULT '',
        media_failed_reason TEXT NOT NULL DEFAULT '', ocr_status TEXT NOT NULL DEFAULT '', ocr_text TEXT NOT NULL DEFAULT '',
        ocr_at TEXT NOT NULL DEFAULT '', ocr_error TEXT NOT NULL DEFAULT '', review TEXT NOT NULL DEFAULT 'baru',
        site TEXT NOT NULL DEFAULT '', key_id TEXT NOT NULL DEFAULT '', captured_at TEXT NOT NULL DEFAULT '', received_at TEXT NOT NULL)""")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_wa_messages_kind_date ON wa_messages(kind, sent_date)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_wa_messages_ocr ON wa_messages(ocr_status)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_wa_messages_received ON wa_messages(received_at)")
    conn.execute("""CREATE TABLE IF NOT EXISTS wa_links (
        message_id TEXT PRIMARY KEY, module TEXT NOT NULL, scope TEXT NOT NULL DEFAULT '', site TEXT NOT NULL DEFAULT '',
        karyawan_id TEXT NOT NULL, karyawan_nama TEXT NOT NULL DEFAULT '', tanggal TEXT NOT NULL, jam TEXT NOT NULL DEFAULT '',
        by_user TEXT NOT NULL DEFAULT '', at TEXT NOT NULL)""")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_wa_links_scope ON wa_links(module, scope, tanggal)")


# ---------------------------------------------------------------------------
# Kunci extension
# ---------------------------------------------------------------------------
def _hash_key(key: str) -> str:
    return hashlib.sha256(key.encode("utf-8")).hexdigest()


def create_key(conn: dbapi.Connection, name: str, site: str, username: str) -> dict[str, Any]:
    name = re.sub(r"[\x00-\x1f\x7f]", " ", str(name or "")).strip()[:80]
    if not name:
        raise StoreError("Nama kunci wajib diisi (mis. HP admin GW SUB).")
    key = "shwa_" + secrets.token_urlsafe(32)
    kid = uuid.uuid4().hex
    conn.execute("INSERT INTO wa_ext_keys(id,name,key_hash,prefix,site,created_by,created_at) VALUES(?,?,?,?,?,?,?)",
                 (kid, name, _hash_key(key), key[:10], str(site or "").strip()[:120], username, _iso()))
    return {"id": kid, "name": name, "site": str(site or "").strip(), "key": key, "prefix": key[:10]}


def list_keys(conn: dbapi.Connection) -> list[dict[str, Any]]:
    rows = conn.execute("""SELECT k.*, (SELECT COUNT(*) FROM wa_messages m WHERE m.key_id=k.id) AS messages
        FROM wa_ext_keys k ORDER BY k.revoked_at<>'', k.created_at DESC""").fetchall()
    return [{k: r[k] for k in ("id", "name", "prefix", "site", "created_by", "created_at", "last_used_at", "last_group", "revoked_at",
                               "messages")} for r in rows]


def revoke_key(conn: dbapi.Connection, key_id: str) -> dict[str, Any]:
    r = conn.execute("SELECT id, name FROM wa_ext_keys WHERE id=?", (str(key_id),)).fetchone()
    if not r:
        raise StoreError("Kunci tidak ditemukan.", 404)
    conn.execute("UPDATE wa_ext_keys SET revoked_at=? WHERE id=? AND revoked_at=''", (_iso(), r["id"]))
    return {"id": r["id"], "name": r["name"]}


def verify_key(conn: dbapi.Connection, key: str | None) -> dbapi.Row | None:
    key = str(key or "").strip()
    if not key.startswith("shwa_") or len(key) > 100:
        return None
    r = conn.execute("SELECT * FROM wa_ext_keys WHERE key_hash=? AND revoked_at=''", (_hash_key(key),)).fetchone()
    return r


# ---------------------------------------------------------------------------
# Pesan masuk dari extension
# ---------------------------------------------------------------------------
def _short(meta: dict[str, Any], name: str, limit: int = MAX_SHORT) -> str:
    v = meta.get(name)
    if v is None:
        return ""
    if not isinstance(v, (str, int, float)):
        raise StoreError(f"{name} tidak valid")
    s = str(v)
    if len(s) > limit:
        raise StoreError(f"{name} terlalu panjang")
    return s.replace("\x00", "")


def parse_metadata(raw: str | bytes) -> dict[str, Any]:
    if len(raw) > MAX_METADATA_BYTES:
        raise StoreError("metadata terlalu besar", 413)
    try:
        meta = json.loads(raw)
    except ValueError:
        raise StoreError("metadata bukan JSON yang valid")
    if not isinstance(meta, dict):
        raise StoreError("metadata harus berupa objek JSON")
    return meta


def _sent(meta: dict[str, Any], tz: ZoneInfo) -> tuple[str, str, str, str]:
    """(sent_at ISO UTC, sent_date, sent_time, date_source) — tidak ada tanggal yang dikarang."""
    now = _now()
    source = _short(meta, "dateSource") or "unknown"
    if source not in DATE_SOURCES:
        raise StoreError("dateSource tidak valid")
    at: datetime | None = None
    ms = meta.get("sentAt")
    if ms not in (None, "", 0):
        if not isinstance(ms, (int, float)) or isinstance(ms, bool):
            raise StoreError("sentAt tidak valid")
        at = datetime.fromtimestamp(ms / 1000, timezone.utc)
        if at < MIN_SENT or at > now + timedelta(hours=48):
            raise StoreError("sentAt di luar rentang yang masuk akal")
    sent_date = ""
    iso = _short(meta, "isoDate")
    if iso:
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", iso):
            raise StoreError("isoDate harus berformat YYYY-MM-DD")
        try:
            day = datetime.strptime(iso, "%Y-%m-%d").replace(tzinfo=tz)
        except ValueError:
            raise StoreError("isoDate harus berformat YYYY-MM-DD")
        if day < MIN_SENT or day > now + timedelta(hours=48):
            raise StoreError("isoDate di luar rentang yang masuk akal")
        sent_date = iso
    if not sent_date and at is not None:
        sent_date = at.astimezone(tz).date().isoformat()
    sent_time = at.astimezone(tz).strftime("%H:%M") if at is not None else ""
    tt = _short(meta, "timeText").strip()
    if not sent_time and sent_date:
        m = re.fullmatch(r"(\d{1,2})[:.](\d{2})(?:\s*([AaPp][Mm]))?", tt)
        if m and int(m.group(1)) <= 23 and int(m.group(2)) <= 59:
            h = int(m.group(1))
            ap = (m.group(3) or "").upper()
            h = h + 12 if ap == "PM" and h < 12 else (0 if ap == "AM" and h == 12 else h)
            sent_time = f"{h:02d}:{m.group(2)}"
            if at is None:
                at = datetime.strptime(f"{sent_date} {sent_time}", "%Y-%m-%d %H:%M").replace(tzinfo=tz).astimezone(timezone.utc)
    if not sent_date:
        return "", "", "", "unknown"
    if source == "unknown":
        source = "estimated"
    return (at.isoformat() if at else ""), sent_date, sent_time, source


def _photo_info(data: bytes, claim: Any) -> tuple[str, str, int, int, str]:
    from PIL import Image

    if len(data) > MAX_PHOTO_BYTES:
        raise StoreError("Foto melebihi 10 MB", 413)
    try:
        img = Image.open(io.BytesIO(data))
        fmt = img.format
        width, height = img.size
        img.verify()
    except Exception:
        raise StoreError("File foto rusak atau bukan gambar")
    if fmt not in IMAGE_TYPES:
        raise StoreError(f"Format foto tidak didukung: {fmt}")
    digest = hashlib.sha256(data).hexdigest()
    want = str((claim or {}).get("sha256") or "") if isinstance(claim, dict) else ""
    if want and want.lower() != digest:
        raise StoreError("SHA-256 foto tidak cocok, file kemungkinan rusak saat dikirim")
    mime, ext = IMAGE_TYPES[fmt]
    return mime, ext, width, height, digest


def ingest(conn: dbapi.Connection, data_dir: Path, key_row: Any, meta: dict[str, Any], photo: bytes | None,
           tz: ZoneInfo) -> dict[str, Any]:
    """Simpan satu pesan. Pesan yang sudah ada (message_key sama) → duplikat (tanggal yang kosong dilengkapi)."""
    key = _short(meta, "messageKey", 200).strip()
    wid = _short(meta, "messageId", 128).strip()
    if not key:
        raise StoreError("messageKey wajib diisi")
    if not wid:
        raise StoreError("messageId wajib diisi")
    id_format = _short(meta, "idFormat") or "new"
    if id_format not in ("new", "legacy"):
        raise StoreError("idFormat tidak valid")
    kind = _short(meta, "kind")
    if kind not in KINDS:
        raise StoreError("kind tidak valid")
    text = _short(meta, "text", MAX_TEXT)
    warnings = meta.get("warnings") or []
    if not isinstance(warnings, list) or len(warnings) > 20:
        raise StoreError("jumlah warnings terlalu banyak")
    warnings = [str(w)[:300] for w in warnings]
    failed = _short(meta, "mediaFailedReason")
    if photo and kind != "photo":
        raise StoreError("file foto hanya boleh dilampirkan pada pesan berjenis photo")
    if kind == "photo" and not photo and not failed:
        raise StoreError("pesan foto wajib menyertakan file foto atau alasan gagal")
    sent_at, sent_date, sent_time, source = _sent(meta, tz)
    group = _short(meta, "groupName").strip()
    conn.execute("UPDATE wa_ext_keys SET last_used_at=?, last_group=? WHERE id=?", (_iso(), group[:120], key_row["id"]))

    old = conn.execute("SELECT id, sent_date FROM wa_messages WHERE message_key=?", (key,)).fetchone()
    if old:
        if not old["sent_date"] and sent_date:
            conn.execute("UPDATE wa_messages SET sent_at=?, sent_date=?, sent_time=?, date_source=? WHERE id=? AND sent_date=''",
                         (sent_at, sent_date, sent_time, source, old["id"]))
        return {"id": old["id"], "status": "duplicate"}

    mid = uuid.uuid4().hex
    photo_fields = ("", "", 0, 0, 0, "", "")
    if photo:
        mime, ext, w, h, digest = _photo_info(photo, meta.get("photo"))
        rel = f"{_now():%Y/%m/%d}/{mid}{ext}"
        target = data_dir / "absen_wa" / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(photo)
        photo_fields = (rel, mime, len(photo), w, h, digest, "pending")
    from_me = meta.get("fromMe")
    captured = meta.get("capturedAt")
    captured_at = (datetime.fromtimestamp(captured / 1000, timezone.utc).isoformat()
                   if isinstance(captured, (int, float)) and not isinstance(captured, bool) and captured > 0 else "")
    try:
        conn.execute("""INSERT INTO wa_messages(id,message_key,wa_message_id,id_format,kind,group_name,chat_id,from_me,sender_id,sender_name,
            text,document_name,document_meta,pre_plain_text,time_text,sent_at,sent_date,sent_time,date_source,warnings_json,
            photo_file,photo_mime,photo_size,photo_w,photo_h,photo_sha256,ocr_status,media_failed_reason,site,key_id,captured_at,received_at)
            VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                     (mid, key, wid, id_format, kind, group, _short(meta, "chatId"),
                      None if from_me is None else (1 if from_me else 0), _short(meta, "senderId"), _short(meta, "senderName"),
                      text, _short(meta, "documentFileName"), _short(meta, "documentMeta"), _short(meta, "prePlainText"),
                      _short(meta, "timeText"), sent_at, sent_date, sent_time, source, json.dumps(warnings, ensure_ascii=False),
                      *photo_fields, failed, str(key_row["site"] or ""), key_row["id"], captured_at, _iso()))
    except dbapi.IntegrityError:  # dikirim bersamaan dua kali
        if photo:
            (data_dir / "absen_wa" / photo_fields[0]).unlink(missing_ok=True)
        r = conn.execute("SELECT id FROM wa_messages WHERE message_key=?", (key,)).fetchone()
        return {"id": r["id"] if r else "", "status": "duplicate"}
    return {"id": mid, "status": "created"}


# ---------------------------------------------------------------------------
# Baca stempel waktu foto (OCR)
# ---------------------------------------------------------------------------
def photo_path(data_dir: Path, row: Any) -> Path:
    rel = str(row["photo_file"] or "")
    if not re.fullmatch(r"\d{4}/\d{2}/\d{2}/[0-9a-f]{32}\.(jpg|png|webp)", rel):
        raise StoreError("Foto tidak ditemukan.", 404)
    return data_dir / "absen_wa" / rel


def ocr_pending_ids(conn: dbapi.Connection, limit: int = 20) -> list[str]:
    return [r["id"] for r in conn.execute(
        "SELECT id FROM wa_messages WHERE ocr_status='pending' AND photo_file<>'' ORDER BY received_at LIMIT ?", (int(limit),))]


def ocr_one(conn: dbapi.Connection, data_dir: Path, message_id: str, run_ocr: Callable[[bytes, int], str],
            trust_single: bool = False) -> str:
    """Baca stempel satu foto. Hasil disimpan sebagai teks 'DD/MM/YYYY HH:MM:SS' (dibaca extract_dates)."""
    row = conn.execute("SELECT * FROM wa_messages WHERE id=?", (message_id,)).fetchone()
    if not row or not row["photo_file"]:
        return ""
    status, text, err = "tanpa_stempel", "", ""
    try:
        stamp = wa.read_stamp(photo_path(data_dir, row).read_bytes(), run_ocr, trust_single=trust_single)
        if stamp:
            status, text = "selesai", stamp.strftime("%d/%m/%Y %H:%M:%S")
    except (OSError, ValueError, StoreError) as exc:
        status, err = "gagal", str(exc)[:200]
    except Exception as exc:  # noqa: BLE001 — Pillow/PaddleOCR bisa melempar apa saja; satu foto tidak boleh menghentikan yang lain
        status, err = "gagal", f"{type(exc).__name__}"[:200]
    conn.execute("UPDATE wa_messages SET ocr_status=?, ocr_text=?, ocr_error=?, ocr_at=? WHERE id=?", (status, text, err, _iso(), message_id))
    return status


def retry_ocr(conn: dbapi.Connection, ids: list[str]) -> int:
    n = 0
    for i in ids:
        n += conn.execute("UPDATE wa_messages SET ocr_status='pending', ocr_error='' WHERE id=? AND photo_file<>''", (i,)).rowcount
    return n


# ---------------------------------------------------------------------------
# Daftar pesan
# ---------------------------------------------------------------------------
def _site_clause(sites: list[str] | None, col: str = "m.site") -> tuple[str, list[Any]]:
    if sites is None:
        return "", []
    if not sites:
        return f" AND {col}=''", []
    return f" AND ({col}='' OR lower({col}) IN ({','.join('?' * len(sites))}))", list(sites)


def public_message(r: Any, link: Any = None) -> dict[str, Any]:
    return {"id": r["id"], "kind": r["kind"], "group": r["group_name"], "sender": r["sender_name"], "text": r["text"],
            "document": r["document_name"], "sent_date": r["sent_date"], "sent_time": r["sent_time"], "date_source": r["date_source"],
            "has_photo": bool(r["photo_file"]), "photo_url": f"/api/v1/absen-wa/messages/{r['id']}/photo" if r["photo_file"] else "",
            "media_failed": r["media_failed_reason"], "ocr_status": r["ocr_status"], "ocr_text": r["ocr_text"], "review": r["review"],
            "site": r["site"], "received_at": r["received_at"],
            "link": ({"module": link["module"], "scope": link["scope"], "karyawan_nama": link["karyawan_nama"], "tanggal": link["tanggal"]}
                     if link else None)}


def list_messages(conn: dbapi.Connection, sites: list[str] | None, kind: str = "", date_from: str = "", date_to: str = "",
                  group: str = "", state: str = "", q: str = "", limit: int = 200, offset: int = 0) -> dict[str, Any]:
    where, params = "WHERE 1=1", []
    if kind == "lainnya":  # 2.0.2: dokumen, video, audio, dll. (tab "Lainnya" seperti di extension)
        where += " AND m.kind NOT IN ('photo','text')"
    elif kind:
        where += " AND m.kind=?"; params.append(kind)
    if date_from:
        where += " AND m.sent_date>=?"; params.append(date_from)
    if date_to:
        where += " AND m.sent_date<=?"; params.append(date_to)
    if group:
        where += " AND m.group_name=?"; params.append(group)
    if state == "abaikan":
        where += " AND m.review='abaikan'"
    elif state == "belum":
        where += " AND m.review<>'abaikan' AND l.message_id IS NULL"
    elif state == "sudah":
        where += " AND l.message_id IS NOT NULL"
    if q:
        where += " AND (m.text LIKE ? OR m.sender_name LIKE ?)"; params += [f"%{q}%", f"%{q}%"]
    sc, sp = _site_clause(sites)
    where += sc; params += sp
    base = f"FROM wa_messages m LEFT JOIN wa_links l ON l.message_id=m.id {where}"
    total = conn.execute(f"SELECT COUNT(*) {base}", params).fetchone()[0]
    rows = conn.execute(f"""SELECT m.*, l.module AS l_module, l.scope AS l_scope, l.karyawan_nama AS l_nama, l.tanggal AS l_tanggal {base}
        ORDER BY m.sent_date DESC, m.sent_time DESC, m.received_at DESC LIMIT ? OFFSET ?""", [*params, max(1, min(int(limit), 500)),
                                                                                          max(0, int(offset))]).fetchall()
    items = [public_message(r, {"module": r["l_module"], "scope": r["l_scope"], "karyawan_nama": r["l_nama"], "tanggal": r["l_tanggal"]}
                            if r["l_module"] else None) for r in rows]
    groups = [r[0] for r in conn.execute("SELECT DISTINCT group_name FROM wa_messages m WHERE group_name<>''" + sc + " ORDER BY 1", sp)]
    stats = {r["k"]: r["n"] for r in conn.execute(f"SELECT m.kind AS k, COUNT(*) AS n FROM wa_messages m WHERE 1=1{sc} GROUP BY m.kind", sp)}
    pending = conn.execute(f"SELECT COUNT(*) FROM wa_messages m WHERE m.ocr_status='pending'{sc}", sp).fetchone()[0]
    return {"items": items, "total": total, "groups": groups, "stats": stats, "ocr_pending": pending}


def get_message(conn: dbapi.Connection, message_id: str, sites: list[str] | None) -> Any:
    if not re.fullmatch(r"[0-9a-f]{32}", str(message_id or "")):
        raise StoreError("Pesan tidak ditemukan.", 404)
    sc, sp = _site_clause(sites)
    r = conn.execute(f"SELECT m.* FROM wa_messages m WHERE m.id=?{sc}", [message_id, *sp]).fetchone()
    if not r:
        raise StoreError("Pesan tidak ditemukan.", 404)
    return r


def set_review(conn: dbapi.Connection, ids: list[str], review: str, sites: list[str] | None) -> int:
    if review not in ("baru", "abaikan"):
        raise StoreError("Status tidak valid.")
    n = 0
    for i in ids:
        get_message(conn, i, sites)
        n += conn.execute("UPDATE wa_messages SET review=? WHERE id=?", (review, i)).rowcount
    return n


# ---------------------------------------------------------------------------
# Pratinjau "Masukkan ke absensi" & tautan
# ---------------------------------------------------------------------------
def sanitize_roster(roster: Any, limit: int = 5000) -> list[wa.Person]:
    out: list[wa.Person] = []
    for it in roster if isinstance(roster, list) else []:
        if not isinstance(it, dict) or len(out) >= limit:
            continue
        nama = re.sub(r"[\x00-\x1f\x7f]", " ", str(it.get("nama") or "")).strip()[:80]
        kid = re.sub(r"[^\w:.\-| ]", "", str(it.get("id") or ""))[:120]
        if not nama or not kid:
            continue
        nik = re.sub(r"\D", "", str(it.get("nik") or ""))
        out.append(wa.Person(kid, nama, nik if len(nik) == 16 else "", str(it.get("tipe") or "")[:20]))
    return out


def _aliases(conn: dbapi.Connection, module: str, site: str) -> dict[str, str]:
    try:
        rows = conn.execute("SELECT alias_key, target_key FROM absen_ocr_aliases WHERE module=? AND site=?", (module, site)).fetchall()
    except dbapi.OperationalError:
        return {}
    return {wa.normalize_name(r["alias_key"]): wa.normalize_name(r["target_key"]) for r in rows}


def preview(conn: dbapi.Connection, module: str, scope: str, site: str, start: str, end: str, roster: list[wa.Person],
            sites: list[str] | None, only_date: str = "", group: str = "", include_done: bool = False,
            alias_site: str | None = None) -> dict[str, Any]:
    """Foto absen di sekitar periode proyek → usulan karyawan, tanggal, dan jam masuk untuk dicek admin.
    ``site`` = site proyek menurut server (penyaring foto); ``alias_site`` = site yang dipakai tab Absen OCR untuk alias."""
    for v in (start, end):
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", v or ""):
            raise StoreError("Periode proyek tidak valid.")
    if only_date and not (re.fullmatch(r"\d{4}-\d{2}-\d{2}", only_date) and start <= only_date <= end):
        raise StoreError("Tanggal filter harus di dalam periode proyek.")
    lo = (datetime.strptime(start, "%Y-%m-%d") - timedelta(days=2)).date().isoformat()
    hi = (datetime.strptime(end, "%Y-%m-%d") + timedelta(days=2)).date().isoformat()
    sc, sp = _site_clause(sites)
    own_site, osp = "", []
    if site:
        own_site, osp = " AND (m.site='' OR lower(m.site)=lower(?))", [site]
    gw, gp = (" AND m.group_name=?", [group]) if group else ("", [])
    rows = conn.execute(f"""SELECT m.*, l.module AS l_module, l.scope AS l_scope, l.karyawan_nama AS l_nama, l.tanggal AS l_tanggal
        FROM wa_messages m LEFT JOIN wa_links l ON l.message_id=m.id
        WHERE m.kind='photo' AND m.photo_file<>'' AND m.review<>'abaikan' AND (m.sent_date='' OR m.sent_date BETWEEN ? AND ?){sc}{own_site}{gw}
        ORDER BY m.sent_date, m.sent_time, m.received_at""", [lo, hi, *sp, *osp, *gp]).fetchall()
    aliases = _aliases(conn, module, site)
    if alias_site is not None and alias_site != site:
        aliases = {**_aliases(conn, module, alias_site), **aliases}
    taken = {(r["karyawan_id"], r["tanggal"]): r for r in conn.execute(
        "SELECT karyawan_id, tanggal, message_id FROM wa_links WHERE module=? AND scope=?", (module, scope))}
    items: list[dict[str, Any]] = []
    for r in rows:
        p = wa.propose({"caption": r["text"], "sent_date": r["sent_date"], "sent_time": r["sent_time"], "ocr_text": r["ocr_text"]},
                       start, end, roster, aliases)
        it = {"id": r["id"], "photo_url": f"/api/v1/absen-wa/messages/{r['id']}/photo", "caption": r["text"], "sender": r["sender_name"],
              "group": r["group_name"], "sent_date": r["sent_date"], "sent_time": r["sent_time"], "ocr_status": r["ocr_status"], **p}
        if r["l_module"]:
            here = r["l_module"] == module and r["l_scope"] == scope
            it["status"] = "sudah"
            it["notes"] = it["notes"] + [f"Sudah dimasukkan di {'proyek ini' if here else 'proyek lain'}: {r['l_nama']} tanggal {r['l_tanggal']}."]
            if not include_done:
                continue
        elif not it["tanggal"]:
            it["status"] = "tanpa_tanggal"
        elif not start <= it["tanggal"] <= end:
            it["status"] = "luar_periode"
            if r["sent_date"] and not start <= r["sent_date"] <= end:
                continue  # dikirim di luar periode & foto juga di luar: bukan milik periode ini
        if it["status"] != "sudah" and it["karyawan_id"] and (it["karyawan_id"], it["tanggal"]) in taken:
            it["notes"].append("Orang ini di tanggal itu sudah punya foto absen WA lain.")
            it["sudah_ada"] = True
        if only_date and it["tanggal"] != only_date:
            continue
        items.append(it)
    items.sort(key=lambda x: (x["tanggal"] or "9999", x["jam"] or "", x["sent_time"] or ""))
    summary: dict[str, int] = {}
    for it in items:
        summary[it["status"]] = summary.get(it["status"], 0) + 1
    out = {"start": start, "end": end, "site": site, "summary": summary, "total": len(items), "truncated": len(items) > PREVIEW_LIMIT,
           "items": items[:PREVIEW_LIMIT],
           "ocr_pending": sum(1 for r in rows if r["ocr_status"] == "pending"),
           "groups": sorted({r["group_name"] for r in rows if r["group_name"]})}
    return out


def record_links(conn: dbapi.Connection, module: str, scope: str, site: str, items: Any, username: str,
                 sites: list[str] | None) -> dict[str, Any]:
    """Catat foto yang sudah ditulis modul ke absensinya + pelajari ejaan caption sebagai alias."""
    if not isinstance(items, list) or not items or len(items) > LINK_LIMIT:
        raise StoreError(f"Pilih 1–{LINK_LIMIT} foto.")
    linked, skipped, aliases = 0, [], 0
    for it in items:
        if not isinstance(it, dict):
            continue
        mid = str(it.get("id") or "")
        tanggal, jam = str(it.get("tanggal") or ""), str(it.get("jam") or "")
        kid = re.sub(r"[^\w:.\-| ]", "", str(it.get("karyawan_id") or ""))[:120]
        nama = re.sub(r"[\x00-\x1f\x7f]", " ", str(it.get("karyawan_nama") or "")).strip()[:80]
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", tanggal) or not kid or (jam and not re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", jam)):
            skipped.append({"id": mid, "why": "data tidak lengkap"}); continue
        try:
            row = get_message(conn, mid, sites)
        except StoreError:
            skipped.append({"id": mid, "why": "foto tidak ditemukan"}); continue
        old = conn.execute("SELECT module, scope FROM wa_links WHERE message_id=?", (mid,)).fetchone()
        if old and (old["module"], old["scope"]) != (module, scope):
            skipped.append({"id": mid, "why": "sudah dimasukkan di proyek lain"}); continue
        conn.execute("""INSERT INTO wa_links(message_id,module,scope,site,karyawan_id,karyawan_nama,tanggal,jam,by_user,at) VALUES(?,?,?,?,?,?,?,?,?,?)
            ON CONFLICT(message_id) DO UPDATE SET karyawan_id=excluded.karyawan_id, karyawan_nama=excluded.karyawan_nama,
            tanggal=excluded.tanggal, jam=excluded.jam, by_user=excluded.by_user, at=excluded.at""",
                     (mid, module, scope, site, kid, nama, tanggal, jam, username, _iso()))
        linked += 1
        cap, target = wa.caption_name(row["text"]), wa.normalize_name(nama)
        if cap and target and cap != target and not wa.find_nik(row["text"]):
            conn.execute("""INSERT INTO absen_ocr_aliases(module,site,alias_key,alias_name,target_key,target_name,created_by,created_at)
                VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(module,site,alias_key) DO UPDATE SET alias_name=excluded.alias_name,
                target_key=excluded.target_key, target_name=excluded.target_name, created_by=excluded.created_by""",
                         (module, site, cap, cap[:80], target, nama, username, _iso()))
            aliases += 1
    return {"linked": linked, "skipped": skipped, "aliases": aliases}


def unlink(conn: dbapi.Connection, message_id: str, sites: list[str] | None) -> dict[str, Any]:
    get_message(conn, message_id, sites)
    r = conn.execute("SELECT * FROM wa_links WHERE message_id=?", (message_id,)).fetchone()
    if not r:
        raise StoreError("Foto ini belum dimasukkan ke absensi.", 404)
    conn.execute("DELETE FROM wa_links WHERE message_id=?", (message_id,))
    return {"module": r["module"], "scope": r["scope"], "tanggal": r["tanggal"], "karyawan_nama": r["karyawan_nama"]}


def purge_older_than(conn: dbapi.Connection, data_dir: Path, days: int) -> int:
    cutoff = _iso(_now() - timedelta(days=days))
    rows = conn.execute("SELECT id, photo_file FROM wa_messages WHERE received_at<?", (cutoff,)).fetchall()
    for r in rows:
        if r["photo_file"]:
            try:
                photo_path(data_dir, r).unlink(missing_ok=True)
            except StoreError:
                pass
        conn.execute("DELETE FROM wa_links WHERE message_id=?", (r["id"],))
        conn.execute("DELETE FROM wa_messages WHERE id=?", (r["id"],))
    return len(rows)
