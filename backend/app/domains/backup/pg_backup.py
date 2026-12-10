"""V61 — Cadangan, pemulihan, dan pemindahan data lama untuk database PostgreSQL.

Format cadangan (``shelter-YYYYMMDD-HHMMSS.zip``)::

    manifest.json          {"format": "shelter-pg-1", "app_version": "...", "created_at": "...", "tables": {nama: {"columns": [...], "rows": n}}}
    data/<tabel>.tsv       isi tabel dalam format teks COPY PostgreSQL (baris pertama = nama kolom)
    uploads/pkhl/...       (opsional) file kontrak, sama seperti sebelumnya

Pemulihan menerima format di atas, juga cadangan lama dari versi SQLite (``.db.gz`` atau ``.zip`` berisi ``shelter.db``):
isi SQLite dibaca lalu disalin ke PostgreSQL (:func:`import_sqlite`).
"""
from __future__ import annotations

import io
import json
import re
import sqlite3
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

from app.core import dbcompat as dbapi

FORMAT = "shelter-pg-1"
NIK_UNIQUE_INDEX = "idx_employees_nik_unique"


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


# ---------------------------------------------------------------------------
# Struktur tabel
# ---------------------------------------------------------------------------
def table_columns(conn: dbapi.Connection) -> dict[str, list[tuple[str, str]]]:
    """{tabel: [(kolom, tipe), ...]} untuk tabel di schema aktif, urut posisi kolom."""
    out: dict[str, list[tuple[str, str]]] = {}
    for r in conn.execute("""SELECT c.table_name, c.column_name, c.data_type FROM information_schema.columns c
            JOIN information_schema.tables t ON t.table_schema=c.table_schema AND t.table_name=c.table_name AND t.table_type='BASE TABLE'
            WHERE c.table_schema=current_schema() ORDER BY c.table_name, c.ordinal_position"""):
        out.setdefault(r[0], []).append((r[1], r[2]))
    return out


def _fk_order(conn: dbapi.Connection, names: list[str]) -> list[str]:
    """Urutan tabel induk sebelum tabel anak (kunci tamu)."""
    deps: dict[str, set[str]] = {n: set() for n in names}
    for r in conn.execute("""SELECT tc.table_name AS child, ccu.table_name AS parent FROM information_schema.table_constraints tc
            JOIN information_schema.constraint_column_usage ccu ON ccu.constraint_name=tc.constraint_name AND ccu.table_schema=tc.table_schema
            WHERE tc.constraint_type='FOREIGN KEY' AND tc.table_schema=current_schema()"""):
        if r[0] in deps and r[1] in deps and r[0] != r[1]:
            deps[r[0]].add(r[1])
    ordered: list[str] = []
    seen: set[str] = set()

    def visit(n: str, stack: tuple[str, ...] = ()) -> None:
        if n in seen or n in stack:
            return
        for p in sorted(deps[n]):
            visit(p, stack + (n,))
        seen.add(n)
        ordered.append(n)

    for n in sorted(names):
        visit(n)
    return ordered


def _foreign_keys(conn: dbapi.Connection) -> list[tuple[str, str, str]]:
    """[(tabel, nama_constraint, definisi)] untuk semua kunci tamu di schema aktif."""
    return [(r[0], r[1], r[2]) for r in conn.execute("""SELECT cl.relname, c.conname, pg_get_constraintdef(c.oid)
        FROM pg_constraint c JOIN pg_class cl ON cl.oid=c.conrelid JOIN pg_namespace n ON n.oid=cl.relnamespace
        WHERE c.contype='f' AND n.nspname=current_schema() ORDER BY cl.relname, c.conname""")]


def _drop_foreign_keys(conn: dbapi.Connection) -> list[tuple[str, str, str]]:
    fks = _foreign_keys(conn)
    for table, name, _ in fks:
        conn.execute(f'ALTER TABLE "{table}" DROP CONSTRAINT "{name}"')
    return fks


def _restore_foreign_keys(conn: dbapi.Connection, fks: list[tuple[str, str, str]]) -> list[dict[str, Any]]:
    """Pasang kembali kunci tamu. Data lama dari SQLite (yang dulu tidak memeriksa kunci tamu) bisa berisi baris yatim:
    constraint tetap dipasang (NOT VALID) sehingga data baru tetap diperiksa, dan baris lama dilaporkan, tidak dihapus."""
    orphans: list[dict[str, Any]] = []
    for table, name, definition in fks:
        definition = re.sub(r"\s+NOT VALID\s*$", "", definition)
        conn.execute(f'ALTER TABLE "{table}" ADD CONSTRAINT "{name}" {definition} NOT VALID')
        try:
            conn.execute(f'ALTER TABLE "{table}" VALIDATE CONSTRAINT "{name}"')
        except dbapi.IntegrityError:
            m = re.match(r"FOREIGN KEY \((\w+)\) REFERENCES (\w+)\((\w+)\)", definition)
            n = 0
            if m:
                n = conn.execute(f'SELECT COUNT(*) FROM "{table}" t WHERE t."{m.group(1)}" IS NOT NULL AND NOT EXISTS '
                                 f'(SELECT 1 FROM "{m.group(2)}" p WHERE p."{m.group(3)}"=t."{m.group(1)}")').fetchone()[0]
            orphans.append({"table": table, "constraint": name, "rows": n})
    return orphans


def _reset_sequences(conn: dbapi.Connection) -> None:
    for r in conn.execute("""SELECT table_name, column_name FROM information_schema.columns
            WHERE table_schema=current_schema() AND column_default LIKE 'nextval(%'""").fetchall():
        t, c = r[0], r[1]
        conn.execute(f"""SELECT setval(pg_get_serial_sequence('"{t}"', '{c}'), COALESCE((SELECT MAX("{c}") FROM "{t}"), 0) + 1, false)""")


def _truncate(conn: dbapi.Connection, names: list[str]) -> None:
    if names:
        conn.execute("TRUNCATE " + ", ".join(f'"{n}"' for n in names) + " RESTART IDENTITY CASCADE")


def ensure_nik_unique(conn: dbapi.Connection) -> bool:
    """Pasang indeks unik NIK (1 NIK = 1 karyawan). False bila data masih berisi NIK ganda (perlu digabung dulu)."""
    try:
        conn.execute("SET CONSTRAINTS ALL IMMEDIATE")
        conn.execute(f"CREATE UNIQUE INDEX IF NOT EXISTS {NIK_UNIQUE_INDEX} ON employees(nik) WHERE nik<>''")
    except dbapi.IntegrityError:
        conn.execute("""INSERT INTO app_meta(key,value,updated_at) VALUES('nik_unique_pending','1',?)
            ON CONFLICT(key) DO UPDATE SET value='1', updated_at=excluded.updated_at""", (_now(),))
        return False
    conn.execute("DELETE FROM app_meta WHERE key='nik_unique_pending'")
    return True


def duplicate_niks(conn: dbapi.Connection) -> list[dict[str, Any]]:
    return [{"nik": r["nik"], "count": r["n"], "names": r["names"]} for r in conn.execute(
        """SELECT nik, COUNT(*) AS n, string_agg(employee_name || ' (' || COALESCE(NULLIF(site_name,''),'tanpa site') || ')', '; ') AS names
           FROM employees WHERE nik<>'' GROUP BY nik HAVING COUNT(*)>1 ORDER BY nik""")]


# ---------------------------------------------------------------------------
# Cadangan
# ---------------------------------------------------------------------------
def dump(conn: dbapi.Connection, z: zipfile.ZipFile, app_version: str = "") -> dict[str, Any]:
    """Tulis seluruh tabel ke arsip zip yang sudah dibuka. Satu snapshot konsisten (REPEATABLE READ)."""
    conn.rollback()
    conn.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
    cols = table_columns(conn)
    manifest: dict[str, Any] = {"format": FORMAT, "app_version": app_version, "created_at": _now(), "tables": {}}
    pg = conn.raw
    for table in sorted(cols):
        names = [c for c, _ in cols[table]]
        buf = io.BytesIO()
        buf.write(("\t".join(names) + "\n").encode("utf-8"))
        rows = 0
        with pg.cursor() as cur:
            with cur.copy(f'COPY "{table}" ({", ".join(chr(34) + n + chr(34) for n in names)}) TO STDOUT') as cp:
                for chunk in cp:
                    buf.write(chunk)
                    rows += bytes(chunk).count(b"\n")
        z.writestr(f"data/{table}.tsv", buf.getvalue())
        manifest["tables"][table] = {"columns": names, "rows": rows}
    z.writestr("manifest.json", json.dumps(manifest, ensure_ascii=False, indent=1))
    conn.rollback()
    return manifest


def kind_of(z: zipfile.ZipFile) -> str:
    names = set(z.namelist())
    if "manifest.json" in names:
        return "pg"
    if "shelter.db" in names:
        return "sqlite"
    return ""


def validate(z: zipfile.ZipFile) -> dict[str, Any]:
    try:
        manifest = json.loads(z.read("manifest.json"))
    except (KeyError, ValueError):
        raise ValueError("manifest.json tidak ada atau rusak.")
    if manifest.get("format") != FORMAT or "employees" not in (manifest.get("tables") or {}):
        raise ValueError("File ini bukan cadangan database Monitoring Center.")
    return manifest


def restore(conn: dbapi.Connection, z: zipfile.ZipFile) -> dict[str, Any]:
    """Ganti seluruh isi database dengan isi cadangan PostgreSQL. Satu transaksi: gagal = tidak ada yang berubah.
    Kolom yang tidak ada di versi ini diabaikan; kolom baru memakai nilai bawaan."""
    manifest = validate(z)
    cols = table_columns(conn)
    present = [t for t in manifest["tables"] if t in cols]
    conn.execute(f"DROP INDEX IF EXISTS {NIK_UNIQUE_INDEX}")
    fks = _drop_foreign_keys(conn)
    _truncate(conn, list(cols))
    report: dict[str, Any] = {"tables": 0, "rows": 0, "skipped_tables": sorted(set(manifest["tables"]) - set(cols))}
    pg = conn.raw
    for table in _fk_order(conn, present):
        raw = z.read(f"data/{table}.tsv")
        header, _, body = raw.partition(b"\n")
        src_cols = header.decode("utf-8").split("\t")
        dst = {c for c, _ in cols[table]}
        keep = [i for i, c in enumerate(src_cols) if c in dst]
        names = [src_cols[i] for i in keep]
        if not names:
            continue
        with pg.cursor() as cur:
            with cur.copy(f'COPY "{table}" ({", ".join(chr(34) + n + chr(34) for n in names)}) FROM STDIN') as cp:
                if len(keep) == len(src_cols):
                    cp.write(body)
                else:
                    for line in body.split(b"\n"):
                        if line:
                            parts = line.split(b"\t")
                            cp.write(b"\t".join(parts[i] for i in keep) + b"\n")
        report["tables"] += 1
        report["rows"] += body.count(b"\n")
    report["orphans"] = _restore_foreign_keys(conn, fks)
    _reset_sequences(conn)
    report["nik_unique"] = ensure_nik_unique(conn)
    return report


# ---------------------------------------------------------------------------
# Data lama SQLite → PostgreSQL
# ---------------------------------------------------------------------------
def _copy_text(v: Any) -> str:
    if v is None:
        return "\\N"
    if isinstance(v, (bytes, bytearray, memoryview)):
        return "\\\\x" + bytes(v).hex()
    s = str(v).replace("\x00", "")
    return s.replace("\\", "\\\\").replace("\t", "\\t").replace("\n", "\\n").replace("\r", "\\r")


def _coerce(v: Any, pg_type: str) -> tuple[Any, bool]:
    """Sesuaikan nilai SQLite (tipe longgar) dengan tipe kolom PostgreSQL. (nilai, berubah?)"""
    if v is None:
        return None, False
    if pg_type in ("bigint", "integer", "smallint"):
        if isinstance(v, bool):
            return int(v), False
        if isinstance(v, int):
            return v, False
        if isinstance(v, float) and v.is_integer():
            return int(v), False
        try:
            f = float(str(v).strip())
            return (int(f) if f.is_integer() else round(f)), True
        except ValueError:
            return 0, True
    if pg_type in ("double precision", "real", "numeric"):
        try:
            return float(v), not isinstance(v, (int, float))
        except (TypeError, ValueError):
            return 0.0, True
    if pg_type == "bytea":
        return (v if isinstance(v, (bytes, bytearray)) else str(v).encode("utf-8")), False
    if isinstance(v, (bytes, bytearray)):
        return bytes(v).decode("utf-8", "replace"), True
    return v, False


def import_sqlite(conn: dbapi.Connection, sqlite_path: Path | str, progress: Callable[[str], None] | None = None) -> dict[str, Any]:
    """Salin seluruh isi database SQLite (versi V60 atau lebih lama) ke PostgreSQL. Isi PostgreSQL saat ini DIGANTI.
    Satu transaksi. Struktur tabel sudah dibuat aplikasi; kolom yang tidak ada di SQLite memakai nilai bawaan."""
    src = sqlite3.connect(f"file:{Path(sqlite_path).as_posix()}?mode=ro", uri=True)
    src.row_factory = sqlite3.Row
    try:
        if src.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
            raise ValueError("File SQLite rusak (pemeriksaan integritas gagal).")
        src_tables = [r[0] for r in src.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")]
        if "employees" not in src_tables:
            raise ValueError("File ini bukan database Monitoring Center (tabel employees tidak ada).")
        cols = table_columns(conn)
        present = [t for t in src_tables if t in cols]
        report: dict[str, Any] = {"tables": {}, "rows": 0, "skipped_tables": sorted(set(src_tables) - set(cols)), "adjusted_values": 0}
        conn.execute(f"DROP INDEX IF EXISTS {NIK_UNIQUE_INDEX}")
        fks = _drop_foreign_keys(conn)
        _truncate(conn, list(cols))
        pg = conn.raw
        for table in _fk_order(conn, present):
            types = dict(cols[table])
            src_cols = [r[1] for r in src.execute(f'PRAGMA table_info("{table}")')]
            names = [c for c in src_cols if c in types]
            notnull = {r[0] for r in conn.execute("""SELECT column_name FROM information_schema.columns
                WHERE table_schema=current_schema() AND table_name=? AND is_nullable='NO' AND column_default IS NULL""", (table,))}
            defaults = {r[0]: r[1] for r in conn.execute("""SELECT column_name, column_default FROM information_schema.columns
                WHERE table_schema=current_schema() AND table_name=? AND is_nullable='NO' AND column_default IS NOT NULL""", (table,))}
            if progress:
                progress(f"{table} …")
            n = 0
            with pg.cursor() as cur:
                with cur.copy(f'COPY "{table}" ({", ".join(chr(34) + c + chr(34) for c in names)}) FROM STDIN') as cp:
                    for row in src.execute(f'SELECT {", ".join(chr(34) + c + chr(34) for c in names)} FROM "{table}"'):
                        out = []
                        for c, v in zip(names, row):
                            v, changed = _coerce(v, types[c])
                            if v is None and (c in notnull or c in defaults):
                                # SQLite lama kadang menyimpan NULL di kolom NOT NULL → pakai nilai bawaan kolom
                                d = defaults.get(c, "")
                                v = "" if types[c] in ("text", "character varying") else 0
                                if d and d.startswith("'"):
                                    v = re.sub(r"^'(.*)'(::.*)?$", r"\1", d)
                                changed = True
                            report["adjusted_values"] += 1 if changed else 0
                            out.append(_copy_text(v))
                        cp.write(("\t".join(out) + "\n").encode("utf-8"))
                        n += 1
            report["tables"][table] = n
            report["rows"] += n
        report["orphans"] = _restore_foreign_keys(conn, fks)
        _reset_sequences(conn)
        report["nik_unique"] = ensure_nik_unique(conn)
        report["nik_duplicates"] = [] if report["nik_unique"] else duplicate_niks(conn)
        return report
    finally:
        src.close()
