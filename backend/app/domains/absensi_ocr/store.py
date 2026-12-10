"""V60 — Penyimpanan Absensi OCR (SQLite + file gambar). Murni: menerima ``conn`` dan folder data, tanpa FastAPI.

Tabel (dibuat oleh migrasi 8):
* ``absen_ocr_images``  — satu baris per gambar (modul, lingkup/proyek, hash, status, hasil OCR, siapa/kapan)
* ``absen_ocr_aliases`` — ejaan nama hasil OCR → nama karyawan di proyek, supaya gambar berikutnya langsung cocok

Gambar disimpan di ``<DATA_DIR>/absensi_ocr/<id>.png|jpg`` dengan nama acak; nama file asli hanya disimpan sebagai label.
Hasil OCR berisi nama karyawan, jadi gambar & hasil yang lebih tua dari ``ABSENSI_OCR_RETENTION_DAYS`` dihapus otomatis.
"""
from __future__ import annotations

import hashlib
import io
import json
import re
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from PIL import Image

from app.core import dbcompat as dbapi
from app.domains.absensi_ocr import engine as ocr

MODULES = {"scm": "jnt", "gw": "absensi"}  # nama di UI → nama modul di database proyek
MAX_UPLOAD_FILES = 8
MAX_IMAGE_BYTES = 8 * 1024 * 1024
STATUS_UNREAD, STATUS_READ, STATUS_CHECKED = "belum_dibaca", "sudah_dibaca", "sudah_dicek"
SCOPE_RE = re.compile(r"^[\w .:|~\-]{0,80}$")


class StoreError(Exception):
    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.status = status


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def init_tables(conn: dbapi.Connection) -> None:
    conn.execute("""CREATE TABLE IF NOT EXISTS absen_ocr_images (
        id TEXT PRIMARY KEY,
        module TEXT NOT NULL,
        scope TEXT NOT NULL DEFAULT '',
        site TEXT NOT NULL DEFAULT '',
        filename TEXT NOT NULL DEFAULT '',
        sha256 TEXT NOT NULL,
        ext TEXT NOT NULL,
        size_bytes INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'belum_dibaca',
        tanggal TEXT NOT NULL DEFAULT '',
        result_json TEXT NOT NULL DEFAULT '',
        uploaded_by TEXT NOT NULL DEFAULT '',
        uploaded_at TEXT NOT NULL,
        read_at TEXT NOT NULL DEFAULT '',
        checked_by TEXT NOT NULL DEFAULT '',
        checked_at TEXT NOT NULL DEFAULT '',
        UNIQUE(module, scope, sha256))""")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_absen_ocr_scope ON absen_ocr_images(module, scope, uploaded_at)")
    conn.execute("""CREATE TABLE IF NOT EXISTS absen_ocr_aliases (
        module TEXT NOT NULL,
        site TEXT NOT NULL DEFAULT '',
        alias_key TEXT NOT NULL,
        alias_name TEXT NOT NULL,
        target_key TEXT NOT NULL,
        target_name TEXT NOT NULL,
        created_by TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        PRIMARY KEY(module, site, alias_key))""")


def check_module(module: str) -> str:
    if module not in MODULES:
        raise StoreError("Modul tidak valid (scm atau gw).")
    return module


def check_scope(scope: str) -> str:
    scope = str(scope or "").strip()
    if not SCOPE_RE.match(scope):
        raise StoreError("Lingkup proyek tidak valid.")
    return scope


def images_dir(data_dir: Path) -> Path:
    return Path(data_dir) / "absensi_ocr"


def image_path(data_dir: Path, row: dbapi.Row | dict[str, Any]) -> Path:
    if not re.fullmatch(r"[0-9a-f]{32}", str(row["id"])) or str(row["ext"]) not in (".png", ".jpg"):
        raise StoreError("Gambar tidak valid.", 404)
    return images_dir(data_dir) / f"{row['id']}{row['ext']}"


def _public(row: dbapi.Row, detail: bool = False) -> dict[str, Any]:
    result: dict[str, Any] | None = None
    if row["result_json"]:
        try:
            result = json.loads(row["result_json"])
        except ValueError:
            result = None
    out: dict[str, Any] = {"id": row["id"], "module": row["module"], "scope": row["scope"], "filename": row["filename"],
                           "status": row["status"], "tanggal": row["tanggal"], "uploaded_at": row["uploaded_at"],
                           "uploaded_by": row["uploaded_by"], "checked_at": row["checked_at"], "checked_by": row["checked_by"]}
    if result is not None:
        rows = result.get("rows") or []
        out["rows"] = len(rows)
        out["perlu_review"] = sum(1 for r in rows if r.get("perlu_review"))
    if detail:
        out["result"] = result
    return out


def get_row(conn: dbapi.Connection, image_id: str) -> dbapi.Row:
    if not re.fullmatch(r"[0-9a-f]{32}", str(image_id or "")):
        raise StoreError("Gambar tidak ditemukan.", 404)
    row = conn.execute("SELECT * FROM absen_ocr_images WHERE id=?", (image_id,)).fetchone()
    if not row:
        raise StoreError("Gambar tidak ditemukan.", 404)
    return row


def sniff_image(raw: bytes) -> str:
    """Kembalikan '.png' atau '.jpg' bila isi file benar-benar gambar PNG/JPEG (bukan sekadar ekstensi)."""
    try:
        with Image.open(io.BytesIO(raw)) as im:
            fmt = (im.format or "").upper()
            im.verify()
    except Exception:  # noqa: BLE001
        raise StoreError("Bukan gambar PNG/JPEG yang valid.")
    if fmt == "PNG":
        return ".png"
    if fmt in ("JPEG", "MPO"):
        return ".jpg"
    raise StoreError("Hanya gambar PNG atau JPEG yang didukung.")


def add_image(conn: dbapi.Connection, data_dir: Path, module: str, scope: str, site: str, filename: str, raw: bytes,
              username: str) -> dict[str, Any]:
    """Simpan satu gambar. Hash sama di modul+proyek yang sama → dilewati (``duplicate``)."""
    check_module(module)
    scope = check_scope(scope)
    if len(raw) > MAX_IMAGE_BYTES:
        raise StoreError("Ukuran gambar melebihi 8 MB.", 413)
    ext = sniff_image(raw)
    digest = hashlib.sha256(raw).hexdigest()
    dup = conn.execute("SELECT * FROM absen_ocr_images WHERE module=? AND scope=? AND sha256=?", (module, scope, digest)).fetchone()
    if dup:
        return {"id": dup["id"], "filename": filename, "duplicate": True}
    image_id = uuid.uuid4().hex
    d = images_dir(data_dir)
    d.mkdir(parents=True, exist_ok=True)
    path = d / f"{image_id}{ext}"
    path.write_bytes(raw)
    label = re.sub(r"[\x00-\x1f\x7f/\\]", "_", str(filename or "gambar"))[:120]
    try:
        conn.execute("""INSERT INTO absen_ocr_images(id,module,scope,site,filename,sha256,ext,size_bytes,status,uploaded_by,uploaded_at)
            VALUES(?,?,?,?,?,?,?,?,?,?,?)""", (image_id, module, scope, str(site or "")[:80], label, digest, ext, len(raw),
                                               STATUS_UNREAD, username, _now()))
    except Exception:
        path.unlink(missing_ok=True)
        raise
    return {"id": image_id, "filename": label, "duplicate": False}


def list_images(conn: dbapi.Connection, module: str, scope: str) -> list[dict[str, Any]]:
    check_module(module)
    rows = conn.execute("SELECT * FROM absen_ocr_images WHERE module=? AND scope=? ORDER BY uploaded_at, id",
                        (module, check_scope(scope))).fetchall()
    return [_public(r) for r in rows]


def get_image(conn: dbapi.Connection, image_id: str) -> dict[str, Any]:
    return _public(get_row(conn, image_id), detail=True)


def delete_image(conn: dbapi.Connection, data_dir: Path, image_id: str) -> dict[str, Any]:
    row = get_row(conn, image_id)
    image_path(data_dir, row).unlink(missing_ok=True)
    conn.execute("DELETE FROM absen_ocr_images WHERE id=?", (image_id,))
    return {"module": row["module"], "scope": row["scope"], "filename": row["filename"]}


# ---------------------------------------------------------------------------
# Alias nama
# ---------------------------------------------------------------------------
def alias_rows(conn: dbapi.Connection, module: str, site: str) -> list[dbapi.Row]:
    return conn.execute("SELECT alias_name, target_key FROM absen_ocr_aliases WHERE module=? AND site=?",
                        (check_module(module), str(site or ""))).fetchall()


def sanitize_roster(roster: Any, limit: int = 2000) -> list[dict[str, Any]]:
    """Daftar karyawan kiriman klien: [{id, nama}] — hanya teks pendek, dibatasi jumlahnya."""
    out: list[dict[str, Any]] = []
    for it in roster if isinstance(roster, list) else []:
        if not isinstance(it, dict) or len(out) >= limit:
            continue
        nama = re.sub(r"[\x00-\x1f\x7f]", " ", str(it.get("nama") or "")).strip()[:80]
        if not nama:
            continue
        out.append({"id": re.sub(r"[^\w:.\-| ]", "", str(it.get("id") or ""))[:120], "nama": nama})
    return out


def roster_with_aliases(conn: dbapi.Connection, module: str, site: str, roster: list[dict[str, Any]]) -> list[dict[str, Any]]:
    by_target: dict[str, list[str]] = {}
    for r in alias_rows(conn, module, site):
        by_target.setdefault(r["target_key"], []).append(r["alias_name"])
    return [{**k, "aliases": by_target.get(ocr.normalize_name(k["nama"]), [])} for k in roster]


def learn_aliases(conn: dbapi.Connection, module: str, site: str, username: str, rows: list[dict[str, Any]]) -> int:
    """Ejaan OCR yang berbeda dari nama karyawan yang dipilih disimpan sebagai alias (gambar berikutnya langsung cocok)."""
    n = 0
    for r in rows:
        ocr_name, target = r.get("nama", ""), r.get("nama_match", "")
        a, t = ocr.normalize_name(ocr_name), ocr.normalize_name(target)
        # 2.0: baris yang masih bertanda kuning (tebakan "Mirip" yang belum dicek) tidak dijadikan alias.
        if not a or not t or a == t or not r.get("karyawan_id") or r.get("perlu_review"):
            continue
        conn.execute("""INSERT INTO absen_ocr_aliases(module,site,alias_key,alias_name,target_key,target_name,created_by,created_at)
            VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(module,site,alias_key) DO UPDATE SET alias_name=excluded.alias_name,
            target_key=excluded.target_key, target_name=excluded.target_name, created_by=excluded.created_by""",
                     (module, str(site or ""), a, ocr_name[:80], t, target[:80], username, _now()))
        n += 1
    return n


# ---------------------------------------------------------------------------
# Baca / koreksi / konfirmasi
# ---------------------------------------------------------------------------
def read_image(conn: dbapi.Connection, data_dir: Path, image_id: str, roster: list[dict[str, Any]], lang: str,
               force_date: str = "") -> dict[str, Any]:
    """Jalankan OCR pada satu gambar tersimpan dan simpan hasilnya."""
    row = get_row(conn, image_id)
    path = image_path(data_dir, row)
    if not path.is_file():
        raise StoreError("File gambar hilang dari server. Hapus lalu unggah ulang.", 410)
    full = roster_with_aliases(conn, row["module"], row["site"], roster)
    try:
        result = ocr.scan(path.read_bytes(), lang=lang, roster=full)
    except ocr.OcrError as exc:
        raise StoreError(str(exc), 422) from exc
    if force_date:
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", force_date):
            raise StoreError("Format tanggal harus YYYY-MM-DD.")
        result["tanggal"] = force_date
        result["warnings"] = [w for w in result["warnings"] if not w.startswith("tanggal di header")]
    conn.execute("UPDATE absen_ocr_images SET status=?, tanggal=?, result_json=?, read_at=? WHERE id=?",
                 (STATUS_READ, result["tanggal"], json.dumps(result, ensure_ascii=False), _now(), image_id))
    return get_image(conn, image_id)


def save_edits(conn: dbapi.Connection, image_id: str, tanggal: str, rows: Any) -> dict[str, Any]:
    row = get_row(conn, image_id)
    tanggal = str(tanggal or "")
    if tanggal and not re.fullmatch(r"\d{4}-\d{2}-\d{2}", tanggal):
        raise StoreError("Format tanggal harus YYYY-MM-DD.")
    result = json.loads(row["result_json"]) if row["result_json"] else {"tanggal": "", "header": "", "rows": [], "warnings": []}
    result["rows"], result["tanggal"] = ocr.clean_rows(rows), tanggal
    status = row["status"] if row["status"] != STATUS_UNREAD else STATUS_READ
    conn.execute("UPDATE absen_ocr_images SET result_json=?, tanggal=?, status=? WHERE id=?",
                 (json.dumps(result, ensure_ascii=False), tanggal, status, image_id))
    return get_image(conn, image_id)


def confirm(conn: dbapi.Connection, image_id: str, tanggal: str, rows: Any, username: str, written: int | None = None) -> dict[str, Any]:
    """Tandai gambar sudah dicek (penulisan ke absensi dilakukan modul di browser), simpan koreksi, dan pelajari alias nama."""
    row = get_row(conn, image_id)
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", str(tanggal or "")):
        raise StoreError("Tanggal absensi wajib diisi (YYYY-MM-DD).")
    cleaned = ocr.clean_rows(rows)
    result = json.loads(row["result_json"]) if row["result_json"] else {"tanggal": "", "header": "", "rows": [], "warnings": []}
    result["rows"], result["tanggal"] = cleaned, tanggal
    if written is not None:
        result["written"] = int(written)
    learned = learn_aliases(conn, row["module"], row["site"], username, cleaned)
    conn.execute("UPDATE absen_ocr_images SET status=?, tanggal=?, result_json=?, checked_by=?, checked_at=? WHERE id=?",
                 (STATUS_CHECKED, tanggal, json.dumps(result, ensure_ascii=False), username, _now(), image_id))
    return {"ok": True, "rows": len(cleaned), "aliases": learned, "image": get_image(conn, image_id)}


def purge_older_than(conn: dbapi.Connection, data_dir: Path, days: int) -> int:
    """Hapus gambar (dan hasilnya) yang diunggah lebih dari ``days`` hari lalu. 0 = tidak pernah dihapus."""
    if days <= 0:
        return 0
    cutoff = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat()
    n = 0
    for r in conn.execute("SELECT * FROM absen_ocr_images WHERE uploaded_at<?", (cutoff,)).fetchall():
        try:
            image_path(data_dir, r).unlink(missing_ok=True)
        except (StoreError, OSError):
            pass
        conn.execute("DELETE FROM absen_ocr_images WHERE id=?", (r["id"],))
        n += 1
    return n
