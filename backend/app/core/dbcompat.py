"""V61 — Lapisan basis data PostgreSQL.

Sejak V61 seluruh data disimpan di PostgreSQL (bukan lagi berkas ``shelter.db``). Kode bagian lain tetap memakai
pola yang sama seperti sebelumnya::

    with db() as conn:
        rows = conn.execute("SELECT * FROM employees WHERE nik=?", (nik,)).fetchall()
        rows[0]["employee_name"]; dict(rows[0])

Modul ini menyediakan pola itu di atas psycopg 3:

* ``connect()`` mengambil koneksi dari pool; ``with`` → COMMIT bila sukses, ROLLBACK bila galat, lalu koneksi dikembalikan.
* Penanda ``?`` diubah menjadi ``%s``; ``INSERT OR IGNORE`` → ``ON CONFLICT DO NOTHING``; ``COLLATE NOCASE`` → ``lower()``;
  ``LIKE`` → ``ILIKE`` (LIKE di SQLite tidak membedakan huruf besar/kecil); ``GROUP_CONCAT`` → ``string_agg``;
  tipe DDL ``INTEGER``/``REAL``/``BLOB``/``AUTOINCREMENT`` → ``BIGINT``/``DOUBLE PRECISION``/``BYTEA``/``BIGSERIAL``.
* ``PRAGMA table_info(t)`` dijawab dari ``information_schema`` (bentuk baris sama: cid, name, type, notnull, dflt_value, pk).
* Setiap perintah tulis dibungkus SAVEPOINT, sehingga galat yang ditangkap kode (mis. IntegrityError NIK ganda)
  tidak membatalkan seluruh transaksi — perilakunya sama dengan SQLite.
* Nilai Python dikirim tanpa tipe (``unknown``) agar PostgreSQL menyesuaikan dengan kolomnya, seperti SQLite.
  Hasil ``numeric`` (SUM/AVG) dikembalikan sebagai int/float, bukan Decimal.

Konfigurasi lewat ``.env``: ``DATABASE_URL`` (wajib), ``DB_SCHEMA`` (opsional, bawaan ``public``), ``DB_POOL_MAX`` (bawaan 20).
"""
from __future__ import annotations

import functools
import os
import re
import threading
from typing import Any, Iterable, Iterator, Sequence

import psycopg
import psycopg.errors
from psycopg import pq
from psycopg.adapt import Dumper, Loader
from psycopg_pool import ConnectionPool

# Kelas galat yang dipakai kode lain (dulu sqlite3.IntegrityError, dst.).
Error = psycopg.Error
DatabaseError = psycopg.DatabaseError
IntegrityError = psycopg.IntegrityError
ProgrammingError = psycopg.ProgrammingError


class OperationalError(psycopg.OperationalError):
    """Tabel/kolom tidak ada atau perintah tidak bisa dijalankan (setara sqlite3.OperationalError)."""


# ---------------------------------------------------------------------------
# Baris hasil: bisa diakses dengan indeks (r[0]) dan nama kolom (r["nama"]), dan dict(r) berfungsi.
# ---------------------------------------------------------------------------
class Row:
    __slots__ = ("_values", "_index", "_lower")

    def __init__(self, values: Sequence[Any], index: dict[str, int], lower: dict[str, int]):
        self._values = tuple(values)
        self._index = index
        self._lower = lower

    def __getitem__(self, key: Any) -> Any:
        if isinstance(key, str):
            pos = self._index.get(key)
            if pos is None:
                pos = self._lower.get(key.lower())
                if pos is None:
                    raise IndexError(f"Kolom tidak ada: {key}")
            return self._values[pos]
        return self._values[key]

    def keys(self) -> list[str]:
        return list(self._index)

    def __iter__(self) -> Iterator[Any]:
        return iter(self._values)

    def __len__(self) -> int:
        return len(self._values)

    def __eq__(self, other: object) -> bool:
        if isinstance(other, Row):
            return self._values == other._values and self.keys() == other.keys()
        return NotImplemented

    def __hash__(self) -> int:
        return hash(self._values)

    def __repr__(self) -> str:
        return f"Row({dict(zip(self.keys(), self._values))!r})"


def _row_factory(cursor: psycopg.Cursor) -> Any:
    desc = cursor.description
    if desc is None:
        return lambda values: values
    index: dict[str, int] = {}
    lower: dict[str, int] = {}  # pencarian tanpa membedakan huruf besar/kecil (seperti sqlite3.Row)
    for i, col in enumerate(desc):
        index.setdefault(col.name, i)
        lower.setdefault(col.name.lower(), i)
    return lambda values: Row(values, index, lower)


# ---------------------------------------------------------------------------
# Adaptasi nilai: kirim angka/boolean tanpa tipe agar PostgreSQL menyesuaikan dengan kolom (perilaku SQLite).
# ---------------------------------------------------------------------------
class _IntUnknownDumper(Dumper):
    oid = 0

    def dump(self, obj: Any) -> bytes:
        return str(int(obj)).encode()


class _BoolUnknownDumper(Dumper):
    oid = 0

    def dump(self, obj: Any) -> bytes:
        return b"1" if obj else b"0"


class _FloatUnknownDumper(Dumper):
    oid = 0

    def dump(self, obj: Any) -> bytes:
        return repr(float(obj)).encode()


class _NumericLoader(Loader):
    def load(self, data: Any) -> Any:
        text = bytes(data).decode()
        if "." in text or "e" in text.lower() or text in ("NaN", "Infinity", "-Infinity"):
            return float(text)
        return int(text)


def _configure(conn: psycopg.Connection) -> None:
    conn.adapters.register_dumper(bool, _BoolUnknownDumper)
    conn.adapters.register_dumper(int, _IntUnknownDumper)
    conn.adapters.register_dumper(float, _FloatUnknownDumper)
    conn.adapters.register_loader("numeric", _NumericLoader)
    conn.row_factory = _row_factory
    with conn.cursor() as cur:
        cur.execute(f'SET search_path TO "{current_schema()}"')
        cur.execute("SET lock_timeout = '60s'")
        cur.execute("SET TIME ZONE 'UTC'")
    conn.commit()


# ---------------------------------------------------------------------------
# Terjemahan SQL (hasilnya di-cache per teks perintah)
# ---------------------------------------------------------------------------
_LITERAL_RE = re.compile(r"'(?:[^']|'')*'|\"(?:[^\"]|\"\")*\"|--[^\n]*", re.S)
_WRITE_RE = re.compile(r"^\s*(INSERT|UPDATE|DELETE|REPLACE|CREATE|ALTER|DROP|WITH\b[\s\S]*\b(INSERT|UPDATE|DELETE)\b)", re.I)
_PRAGMA_RE = re.compile(r"^\s*PRAGMA\s+(\w+)\s*(?:\(\s*['\"]?(\w+)['\"]?\s*\))?\s*;?\s*$", re.I)


@functools.lru_cache(maxsize=4096)
def translate(sql: str) -> tuple[str, str]:
    """Kembalikan (jenis, sql_pg). Jenis: read, write, begin, commit, rollback, pragma:<nama>:<arg>."""
    stripped = sql.strip().rstrip(";").strip()
    head = stripped[:20].upper()
    m = _PRAGMA_RE.match(stripped)
    if m:
        return f"pragma:{m.group(1).lower()}:{m.group(2) or ''}", ""
    if re.match(r"^BEGIN(\s+(IMMEDIATE|EXCLUSIVE|DEFERRED))?(\s+TRANSACTION)?$", stripped, re.I):
        return ("begin_immediate" if re.search(r"IMMEDIATE|EXCLUSIVE", stripped, re.I) else "begin"), ""
    if head.startswith("COMMIT") or re.fullmatch(r"END(\s+TRANSACTION)?", stripped, re.I):
        return "commit", ""
    if re.fullmatch(r"ROLLBACK(\s+TRANSACTION)?", stripped, re.I):
        return "rollback", ""

    # Lindungi literal string & komentar dari penggantian.
    literals: list[str] = []

    def _hold(mt: re.Match) -> str:
        literals.append(mt.group(0))
        return f"\x00{len(literals) - 1}\x00"

    code = _LITERAL_RE.sub(_hold, stripped)
    is_ddl = bool(re.match(r"^\s*(CREATE\s+TABLE|ALTER\s+TABLE)", code, re.I))
    if is_ddl:
        code = re.sub(r"\bINTEGER\s+PRIMARY\s+KEY(\s+AUTOINCREMENT)?\b", "BIGSERIAL PRIMARY KEY", code, flags=re.I)
        code = re.sub(r"\bINTEGER\b", "BIGINT", code, flags=re.I)
        code = re.sub(r"\bREAL\b", "DOUBLE PRECISION", code, flags=re.I)
        code = re.sub(r"\bBLOB\b", "BYTEA", code, flags=re.I)
        code = re.sub(r"\bADD\s+COLUMN\s+(?!IF\s)", "ADD COLUMN IF NOT EXISTS ", code, flags=re.I)
        # Kunci tamu diperiksa saat COMMIT: kode memindahkan referensi (mis. gabung karyawan) sebelum transaksi selesai.
        code = re.sub(r"(\bREFERENCES\s+\w+\s*\([^)]*\))(?!\s*DEFERRABLE)", r"\1 DEFERRABLE INITIALLY DEFERRED", code, flags=re.I)
    ignore = False
    if re.match(r"^\s*INSERT\s+OR\s+IGNORE\s+INTO\b", code, re.I):
        code = re.sub(r"^\s*INSERT\s+OR\s+IGNORE\s+INTO\b", "INSERT INTO", code, flags=re.I)
        ignore = True
    if re.match(r"^\s*(INSERT\s+OR\s+REPLACE|REPLACE)\s+INTO\b", code, re.I):
        raise ValueError("INSERT OR REPLACE tidak didukung di PostgreSQL; gunakan INSERT … ON CONFLICT … DO UPDATE.")
    # "kolom=? COLLATE NOCASE" → perbandingan tanpa huruf besar/kecil
    code = re.sub(r"([\w.]+)\s*=\s*\?\s+COLLATE\s+NOCASE\b", r"lower(\1)=lower(?)", code, flags=re.I)
    code = re.sub(r"([\w.]+(?:\([^()]*\))?)\s+COLLATE\s+NOCASE\b", r"lower(\1)", code, flags=re.I)
    code = re.sub(r"(?<![\w.])(NOT\s+)?LIKE\b", lambda mt: (mt.group(1) or "") + "ILIKE", code, flags=re.I)

    def _group_concat(mt: re.Match) -> str:
        args = mt.group(1)
        if "," in args:
            expr, sep = args.rsplit(",", 1)
            return f"string_agg(CAST({expr.strip()} AS TEXT), {sep.strip()})"
        return f"string_agg(CAST({args.strip()} AS TEXT), ',')"

    code = re.sub(r"\bGROUP_CONCAT\s*\(([^()]*)\)", _group_concat, code, flags=re.I)
    code = re.sub(r"\bdatetime\(\s*\x00(\d+)\x00\s*\)",
                  lambda mt: "to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')" if literals[int(mt.group(1))].lower() == "'now'" else mt.group(0),
                  code, flags=re.I)
    if ignore:
        if re.search(r"\bRETURNING\b", code, re.I):
            code = re.sub(r"\bRETURNING\b", "ON CONFLICT DO NOTHING RETURNING", code, count=1, flags=re.I)
        else:
            code += " ON CONFLICT DO NOTHING"
    # Penanda parameter. Tanda % harus digandakan (psycopg memakai %s).
    code = code.replace("%", "%%").replace("?", "%s")
    out = re.sub(r"\x00(\d+)\x00", lambda mt: literals[int(mt.group(1))].replace("%", "%%"), code)
    kind = "write" if _WRITE_RE.match(out) else "read"
    return kind, out


# ---------------------------------------------------------------------------
# Kursor & koneksi
# ---------------------------------------------------------------------------
class Cursor:
    """Hasil satu perintah. Hasil SELECT sudah diambil seluruhnya, jadi koneksi bisa langsung dipakai lagi."""

    def __init__(self, rows: list[Any] | None = None, rowcount: int = -1, description: Any = None, lastrowid: Any = None):
        self._rows = rows or []
        self._pos = 0
        self.rowcount = rowcount
        self.description = description
        self.lastrowid = lastrowid

    def fetchone(self) -> Any:
        if self._pos >= len(self._rows):
            return None
        row = self._rows[self._pos]
        self._pos += 1
        return row

    def fetchall(self) -> list[Any]:
        rows = self._rows[self._pos:]
        self._pos = len(self._rows)
        return rows

    def fetchmany(self, size: int = 1) -> list[Any]:
        rows = self._rows[self._pos:self._pos + size]
        self._pos += len(rows)
        return rows

    def __iter__(self) -> Iterator[Any]:
        while self._pos < len(self._rows):
            yield self.fetchone()

    def close(self) -> None:
        pass


_ADVISORY_WRITE_LOCK = 7_310_001  # BEGIN IMMEDIATE (penulis tunggal) di SQLite
_ADVISORY_STARTUP_LOCK = 7_310_002


class Connection:
    """Pembungkus koneksi psycopg dengan antarmuka mirip sqlite3.Connection."""

    def __init__(self, pg: psycopg.Connection, pool: ConnectionPool | None):
        self._pg = pg
        self._pool = pool
        self.row_factory = None  # diabaikan (kompatibilitas)

    # --- perintah -----------------------------------------------------------
    def execute(self, sql: str, params: Iterable[Any] | dict[str, Any] | None = None) -> Cursor:
        if self._pg is None:
            raise ProgrammingError("Koneksi database sudah ditutup.")
        kind, query = translate(sql)
        if kind.startswith("pragma:"):
            return self._pragma(kind)
        if kind == "begin":
            return Cursor()
        if kind == "begin_immediate":
            self._raw(f"SELECT pg_advisory_xact_lock({_ADVISORY_WRITE_LOCK})")
            return Cursor()
        if kind == "commit":
            self._pg.commit()
            return Cursor()
        if kind == "rollback":
            self._pg.rollback()
            return Cursor()
        args = tuple(params) if params is not None and not isinstance(params, dict) else (params if params is not None else ())
        if kind == "write":
            return self._guarded(query, args)
        clean = self._pg.info.transaction_status == pq.TransactionStatus.IDLE
        try:
            return self._run(query, args)
        except psycopg.Error as exc:
            if clean:  # belum ada perubahan di transaksi ini → aman dibersihkan
                self._pg.rollback()
            raise _translate_error(exc) from exc

    def _guarded(self, query: str, args: Any) -> Cursor:
        """Perintah tulis dalam SAVEPOINT: bila gagal, hanya perintah ini yang dibatalkan (perilaku SQLite)."""
        self._raw("SAVEPOINT dbc_sp")
        try:
            cur = self._run(query, args)
        except psycopg.Error as exc:
            self._raw("ROLLBACK TO SAVEPOINT dbc_sp")
            self._raw("RELEASE SAVEPOINT dbc_sp")
            raise _translate_error(exc) from exc
        self._raw("RELEASE SAVEPOINT dbc_sp")
        return cur

    def _raw(self, query: str) -> None:
        with self._pg.cursor() as cur:
            cur.execute(query)

    def _run(self, query: str, args: Any) -> Cursor:
        with self._pg.cursor() as cur:
            cur.execute(query, args)
            rows = cur.fetchall() if cur.description is not None else []
            lastrowid = None
            if rows and cur.description is not None and re.match(r"^\s*INSERT\b", query, re.I) and len(cur.description) == 1:
                lastrowid = rows[0][0]
            return Cursor(rows, cur.rowcount, cur.description, lastrowid)

    def executemany(self, sql: str, seq: Iterable[Iterable[Any]]) -> Cursor:
        total = 0
        for params in seq:
            cur = self.execute(sql, params)
            total += max(cur.rowcount, 0)
        return Cursor(rowcount=total)

    def _pragma(self, kind: str) -> Cursor:
        _, name, arg = kind.split(":", 2)
        if name == "table_info" and arg:
            rows = self._run("""SELECT c.ordinal_position - 1 AS cid, c.column_name AS name, upper(c.data_type) AS type,
                    CASE WHEN c.is_nullable='NO' THEN 1 ELSE 0 END AS notnull, c.column_default AS dflt_value,
                    CASE WHEN EXISTS (SELECT 1 FROM information_schema.table_constraints tc
                         JOIN information_schema.key_column_usage k ON k.constraint_name=tc.constraint_name AND k.table_schema=tc.table_schema
                         WHERE tc.table_schema=c.table_schema AND tc.table_name=c.table_name AND tc.constraint_type='PRIMARY KEY'
                         AND k.column_name=c.column_name) THEN 1 ELSE 0 END AS pk
                FROM information_schema.columns c WHERE c.table_schema=current_schema() AND c.table_name=%s
                ORDER BY c.ordinal_position""", (arg.lower(),))
            return rows
        if name in ("integrity_check", "quick_check"):
            return Cursor([("ok",)], 1)
        return Cursor()  # busy_timeout, journal_mode, synchronous, foreign_keys: tidak berlaku di PostgreSQL

    # --- transaksi ----------------------------------------------------------
    def commit(self) -> None:
        if self._pg is not None:
            self._pg.commit()

    def rollback(self) -> None:
        if self._pg is not None:
            self._pg.rollback()

    @property
    def in_transaction(self) -> bool:
        return self._pg is not None and self._pg.info.transaction_status != pq.TransactionStatus.IDLE

    def close(self) -> None:
        pg, self._pg = self._pg, None
        if pg is None:
            return
        try:
            if pg.info.transaction_status != pq.TransactionStatus.IDLE:
                pg.rollback()
        except psycopg.Error:
            pass
        if self._pool is not None:
            self._pool.putconn(pg)
        else:
            pg.close()

    def __enter__(self) -> "Connection":
        return self

    def __exit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
        try:
            if self._pg is not None:
                if exc_type is None:
                    self._pg.commit()
                else:
                    self._pg.rollback()
        finally:
            self.close()

    def __del__(self) -> None:  # jaring pengaman: koneksi yang lupa ditutup kembali ke pool
        try:
            self.close()
        except Exception:
            pass

    # --- akses langsung (cadangan/pulihkan) ---------------------------------
    @property
    def raw(self) -> psycopg.Connection:
        if self._pg is None:
            raise ProgrammingError("Koneksi database sudah ditutup.")
        return self._pg


def _translate_error(exc: psycopg.Error) -> psycopg.Error:
    if isinstance(exc, (psycopg.errors.UndefinedTable, psycopg.errors.UndefinedColumn, psycopg.errors.UndefinedFunction)):
        err = OperationalError(str(exc))
        err.__cause__ = exc
        return err
    return exc


# ---------------------------------------------------------------------------
# Pool koneksi
# ---------------------------------------------------------------------------
_pools: dict[tuple[str, str], ConnectionPool] = {}
_pools_lock = threading.Lock()


def database_url() -> str:
    url = os.getenv("DATABASE_URL", "").strip()
    if not url:
        raise RuntimeError("DATABASE_URL belum diisi di .env. Contoh: DATABASE_URL=postgresql://shelter:katasandi@localhost:5432/shelter")
    return url


def current_schema() -> str:
    schema = os.getenv("DB_SCHEMA", "public").strip() or "public"
    if not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]{0,62}", schema):
        raise RuntimeError("DB_SCHEMA hanya boleh berisi huruf, angka, dan garis bawah.")
    return schema


def _pool() -> ConnectionPool:
    key = (database_url(), current_schema())
    pool = _pools.get(key)
    if pool is not None:
        return pool
    with _pools_lock:
        pool = _pools.get(key)
        if pool is None:
            _ensure_schema(key[0], key[1])
            pool = ConnectionPool(key[0], min_size=1, max_size=int(os.getenv("DB_POOL_MAX", "20")),
                                  kwargs={"autocommit": False}, configure=_configure, open=True,
                                  timeout=float(os.getenv("DB_POOL_TIMEOUT", "60")), name=f"shelter-{key[1]}")
            _pools[key] = pool
    return pool


def _ensure_schema(url: str, schema: str) -> None:
    if schema == "public":
        return
    with psycopg.connect(url, autocommit=True) as pg:
        pg.execute(f"SELECT pg_advisory_lock({_ADVISORY_STARTUP_LOCK + 1})")
        try:
            pg.execute(f'CREATE SCHEMA IF NOT EXISTS "{schema}"')
        finally:
            pg.execute(f"SELECT pg_advisory_unlock({_ADVISORY_STARTUP_LOCK + 1})")


def connect() -> Connection:
    pool = _pool()
    return Connection(pool.getconn(), pool)


def connect_direct() -> Connection:
    """Koneksi di luar pool (skrip baris perintah)."""
    _ensure_schema(database_url(), current_schema())
    pg = psycopg.connect(database_url(), autocommit=False)
    _configure(pg)
    return Connection(pg, None)


def close_pools() -> None:
    with _pools_lock:
        for pool in _pools.values():
            try:
                pool.close()
            except Exception:
                pass
        _pools.clear()


class startup_lock:
    """Kunci saat server mulai (membuat tabel/migrasi) agar beberapa proses tidak membuat skema bersamaan."""

    def __init__(self) -> None:
        self._conn = connect_direct()
        self._conn.raw.autocommit = True
        with self._conn.raw.cursor() as cur:
            cur.execute(f"SELECT pg_advisory_lock({_ADVISORY_STARTUP_LOCK})")

    def release(self) -> None:
        try:
            with self._conn.raw.cursor() as cur:
                cur.execute(f"SELECT pg_advisory_unlock({_ADVISORY_STARTUP_LOCK})")
        finally:
            self._conn.raw.close()


# ---------------------------------------------------------------------------
# Pembantu skema
# ---------------------------------------------------------------------------
def tables(conn: Connection) -> set[str]:
    return {r[0] for r in conn.execute(
        "SELECT table_name FROM information_schema.tables WHERE table_schema=current_schema() AND table_type='BASE TABLE'")}


def table_exists(conn: Connection, name: str) -> bool:
    return name.lower() in tables(conn)


def columns(conn: Connection, table: str) -> list[str]:
    return [r["name"] for r in conn.execute(f"PRAGMA table_info({table})")]


def xact_lock(conn: Connection, key: int) -> None:
    """Kunci penasihat sampai transaksi selesai (mis. rantai hash log aktivitas)."""
    conn.execute("SELECT pg_advisory_xact_lock(?)", (int(key),))


def install_helpers(conn: Connection) -> None:
    """Fungsi bantu agar ekspresi gaya SQLite tetap jalan: SUM(kondisi) menghitung baris yang benar."""
    conn.execute("""DO $dbc$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
                       WHERE p.proname='dbc_bool_add' AND n.nspname=current_schema()) THEN
            CREATE FUNCTION dbc_bool_add(acc bigint, v boolean) RETURNS bigint LANGUAGE sql IMMUTABLE
                AS 'SELECT COALESCE(acc,0) + CASE WHEN v THEN 1 ELSE 0 END';
            CREATE AGGREGATE sum(boolean) (SFUNC = dbc_bool_add, STYPE = bigint);
        END IF;
    END $dbc$""")
