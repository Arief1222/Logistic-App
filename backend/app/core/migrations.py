"""V58 — Migrasi database bernomor dan tercatat.

Setiap migrasi dijalankan tepat sekali, berurutan, dan dicatat di tabel `schema_migrations`
(nomor, nama, waktu, ringkasan hasil). Migrasi baru cukup ditambahkan di daftar `MIGRATIONS`
dengan nomor berikutnya — jangan mengubah migrasi yang sudah pernah dirilis.

Fungsi `init_db*` lama di main.py tetap ada untuk instalasi yang sudah berjalan (semuanya aman diulang);
perubahan struktur mulai V58 ditulis di sini.
"""
from __future__ import annotations

import json
import logging
import shutil
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

from app.core import dbcompat as dbapi

log = logging.getLogger("shelter.migrations")


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _tables(conn: dbapi.Connection) -> set[str]:
    return dbapi.tables(conn)


def m001_hapus_dokumentasi_shelter(conn: dbapi.Connection, ctx: dict[str, Any]) -> dict[str, Any]:
    """Dokumentasi Shelter & Chrome Extension dihapus (V58): tabel pesan WhatsApp, lampiran, absensi Shelter,
    dan hasil OCR dokumen dihapus permanen beserta file lampirannya. Dokumen PKWT/PKHL tidak disentuh."""
    upload_dir: Path = ctx["upload_dir"].resolve()
    keep = {(upload_dir / "pkhl").resolve(), (upload_dir / "pkwt").resolve()}
    tables = _tables(conn)
    files = 0
    if "attachments" in tables:
        for (p,) in conn.execute("SELECT storage_path FROM attachments").fetchall():
            try:
                f = Path(str(p or ""))
                f = (f if f.is_absolute() else upload_dir / f).resolve()
                if upload_dir in f.parents and not any(k == f or k in f.parents for k in keep) and f.is_file():
                    f.unlink()
                    files += 1
            except OSError:
                log.warning("Lampiran Shelter tidak bisa dihapus: %s", p)
    counts = {}
    for t in ("document_extractions", "attendance", "attachments", "imports"):
        if t in tables:
            counts[t] = conn.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0]
            conn.execute(f"DROP TABLE {t}")
    # folder kosong sisa lampiran & cermin Drive lama
    for d in sorted((x for x in upload_dir.rglob("*") if x.is_dir()), key=lambda x: len(x.parts), reverse=True):
        if d.resolve() in keep or any(k in d.resolve().parents for k in keep):
            continue
        try:
            d.rmdir()
        except OSError:
            pass
    mirror = ctx["data_dir"] / "drive-mirror"
    if mirror.is_dir() and not any(mirror.iterdir()):
        shutil.rmtree(mirror, ignore_errors=True)
    conn.execute("DELETE FROM app_meta WHERE key LIKE 'shelter_%' OR key LIKE 'whatsapp_%'")
    return {"rows_deleted": counts, "files_deleted": files}


def m002_tabel_proyek_per_baris(conn: dbapi.Connection, ctx: dict[str, Any]) -> dict[str, Any]:
    """Tabel proyek per baris (projects, proj_members, proj_days, proj_docs). Instalasi tanpa data modul lama
    langsung memakai penyimpanan baru; instalasi dengan data lama menunggu pemindahan (pratinjau → terapkan) oleh pemilik."""
    from app.domains.projects import store as project_store
    project_store.init(conn)
    legacy = conn.execute("SELECT COUNT(*) FROM module_store").fetchone()[0] if "module_store" in _tables(conn) else 0
    if not legacy:
        conn.execute("""INSERT INTO app_meta(key,value,updated_at) VALUES('projects_rows','1',?)
            ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at""", (_now(),))
    return {"legacy_docs": legacy, "enabled": not legacy}


def m003_isi_ringkasan_harian(conn: dbapi.Connection, ctx: dict[str, Any]) -> dict[str, Any]:
    """Isi ringkasan harian bisa dipilih per pengguna (kosong = semua topik)."""
    cols = {r[1] for r in conn.execute("PRAGMA table_info(users)")}
    if "digest_topics" not in cols:
        conn.execute("ALTER TABLE users ADD COLUMN digest_topics TEXT NOT NULL DEFAULT ''")
    return {}


def _cols(conn: dbapi.Connection, table: str) -> set[str]:
    return {r[1] for r in conn.execute(f"PRAGMA table_info({table})")}


def m004_pkhl_zip_dan_lampiran(conn: dbapi.Connection, ctx: dict[str, Any]) -> dict[str, Any]:
    """V59 — Import ZIP PKHL harian.
    - employees: jenis kelamin & tempat lahir (diisi dari PDF kontrak / surat pernyataan).
    - pkhl_documents.work_date: tanggal kerja PKHL harian (dasar retensi 6 bulan). Data lama: diisi dari
      valid_from bila dokumen berlaku satu hari (valid_from = valid_until); selain itu dibiarkan kosong.
    - pkhl_attachments: KTP, foto masuk, surat pernyataan, perjanjian bersama per PKHL."""
    out: dict[str, Any] = {}
    ecols = _cols(conn, "employees")
    for column in ("gender", "place_of_birth"):
        if column not in ecols:
            conn.execute(f"ALTER TABLE employees ADD COLUMN {column} TEXT NOT NULL DEFAULT ''")
    if "work_date" not in _cols(conn, "pkhl_documents"):
        conn.execute("ALTER TABLE pkhl_documents ADD COLUMN work_date TEXT NOT NULL DEFAULT ''")
    out["work_date_backfilled"] = conn.execute(
        "UPDATE pkhl_documents SET work_date=valid_from WHERE work_date='' AND valid_from<>'' AND valid_from=valid_until").rowcount
    conn.execute("CREATE INDEX IF NOT EXISTS idx_pkhl_work_date ON pkhl_documents(work_date)")
    conn.execute("""CREATE TABLE IF NOT EXISTS pkhl_attachments (
        id TEXT PRIMARY KEY,
        employee_id TEXT NOT NULL,
        pkhl_document_id TEXT NOT NULL DEFAULT '',
        kind TEXT NOT NULL CHECK(kind IN ('ktp','foto_masuk','surat_pernyataan','perjanjian_bersama','lain')),
        original_name TEXT NOT NULL DEFAULT '',
        stored_name TEXT NOT NULL UNIQUE,
        sha256 TEXT NOT NULL DEFAULT '',
        mime TEXT NOT NULL DEFAULT '',
        size INTEGER NOT NULL DEFAULT 0,
        work_date TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        created_by TEXT NOT NULL DEFAULT '',
        is_deleted INTEGER NOT NULL DEFAULT 0 CHECK(is_deleted IN (0,1)),
        FOREIGN KEY(employee_id) REFERENCES employees(id))""")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_pkhl_att_doc ON pkhl_attachments(pkhl_document_id, is_deleted)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_pkhl_att_emp ON pkhl_attachments(employee_id, kind, work_date)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_pkhl_att_date ON pkhl_attachments(work_date)")
    (ctx["upload_dir"] / "pkhl" / "lampiran").mkdir(parents=True, exist_ok=True)
    (ctx["data_dir"] / "pkhl_staging").mkdir(parents=True, exist_ok=True)
    return out


def m005_jobs(conn: dbapi.Connection, ctx: dict[str, Any]) -> dict[str, Any]:
    """V59 — Satu sistem job latar belakang dengan progres X/N (impor ZIP, retensi, ekspor template, impor Excel)."""
    conn.execute("""CREATE TABLE IF NOT EXISTS jobs (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        owner_id TEXT NOT NULL DEFAULT '',
        owner_username TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','running','done','failed','cancelled')),
        stage_no INTEGER NOT NULL DEFAULT 0,
        stage_total INTEGER NOT NULL DEFAULT 0,
        stage_label TEXT NOT NULL DEFAULT '',
        done INTEGER NOT NULL DEFAULT 0,
        total INTEGER NOT NULL DEFAULT 0,
        unit TEXT NOT NULL DEFAULT '',
        message TEXT NOT NULL DEFAULT '',
        errors_json TEXT NOT NULL DEFAULT '[]',
        result_json TEXT NOT NULL DEFAULT '{}',
        result_file TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        finished_at TEXT NOT NULL DEFAULT '')""")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_jobs_owner ON jobs(owner_id, created_at)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status, updated_at)")
    (ctx["data_dir"] / "job_files").mkdir(parents=True, exist_ok=True)
    return {}


def m006_template_ekspor(conn: dbapi.Connection, ctx: dict[str, Any]) -> dict[str, Any]:
    """V59 — Template ekspor absensi yang bisa diedit dari dashboard, dengan riwayat versi."""
    conn.execute("""CREATE TABLE IF NOT EXISTS export_templates (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        scope TEXT NOT NULL CHECK(scope IN ('gw','scm')),
        target TEXT NOT NULL DEFAULT '',
        is_default INTEGER NOT NULL DEFAULT 0 CHECK(is_default IN (0,1)),
        is_archived INTEGER NOT NULL DEFAULT 0 CHECK(is_archived IN (0,1)),
        is_builtin INTEGER NOT NULL DEFAULT 0 CHECK(is_builtin IN (0,1)),
        preset_key TEXT NOT NULL DEFAULT '',
        definition_json TEXT NOT NULL DEFAULT '{}',
        version INTEGER NOT NULL DEFAULT 1,
        created_by TEXT NOT NULL DEFAULT '',
        updated_by TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL)""")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_export_templates_scope ON export_templates(scope, target, is_archived)")
    conn.execute("""CREATE TABLE IF NOT EXISTS export_template_versions (
        template_id TEXT NOT NULL,
        version INTEGER NOT NULL,
        name TEXT NOT NULL,
        definition_json TEXT NOT NULL,
        note TEXT NOT NULL DEFAULT '',
        created_by TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        PRIMARY KEY(template_id, version))""")
    return {}


def m007_padanan_nama(conn: dbapi.Connection, ctx: dict[str, Any]) -> dict[str, Any]:
    """V59 — Padanan nama (nama di absensi ↔ NIK Master Data), menggantikan Sheet4/Sheet5 manual."""
    conn.execute("""CREATE TABLE IF NOT EXISTS name_aliases (
        id TEXT PRIMARY KEY,
        scope TEXT NOT NULL DEFAULT 'gw',
        target TEXT NOT NULL DEFAULT '',
        alias_name TEXT NOT NULL,
        alias_key TEXT NOT NULL,
        nik TEXT NOT NULL,
        note TEXT NOT NULL DEFAULT '',
        created_by TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(scope, target, alias_key))""")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_name_aliases_nik ON name_aliases(nik)")
    return {}


def m008_absensi_ocr(conn: dbapi.Connection, ctx: dict[str, Any]) -> dict[str, Any]:
    """V60 — Absensi OCR (Tesseract) di tab SCM & Gateway: tabel gambar absensi + alias ejaan nama."""
    from app.domains.absensi_ocr import store as absensi_ocr_store

    absensi_ocr_store.init_tables(conn)
    return {}


def m009_nik_satu_site_satu_jenis(conn: dbapi.Connection, ctx: dict[str, Any]) -> dict[str, Any]:
    """V61 — Satu NIK hanya untuk satu site dan satu jenis kerja (Reguler/PHL/Kernet).
    Indeks pencarian NIK di proyek + laporan NIK yang saat ini sudah tercatat di lebih dari satu site (data lama tidak diubah;
    aturan berlaku untuk NIK yang baru dimasukkan ke proyek)."""
    from app.domains.projects import store as project_store

    project_store.init(conn)
    conn.execute("CREATE INDEX IF NOT EXISTS idx_proj_members_nik ON proj_members(nik)")
    report = project_store.nik_rule_report(conn)
    return {"nik_multi_site": len(report["multi_site"]), "nik_multi_type": len(report["multi_type"])}


def m010_absen_wa(conn: dbapi.Connection, ctx: dict[str, Any]) -> dict[str, Any]:
    """V62 — Absen WA: kunci extension WhatsApp, pesan & foto dari grup, tautan foto ↔ absensi proyek."""
    from app.domains.absen_wa import store as absen_wa_store

    absen_wa_store.init_tables(conn)
    (ctx["data_dir"] / "absen_wa").mkdir(parents=True, exist_ok=True)
    return {}



def m011_rekap_permintaan(conn: dbapi.Connection, ctx: dict[str, Any]) -> dict[str, Any]:
    """2.0.2 — Rekap Permintaan dari extension WA Tools (permintaan teks + tabel kuota) dan status extension."""
    from app.domains.absen_wa import rekap as absen_wa_rekap

    absen_wa_rekap.init_tables(conn)
    return {}


MIGRATIONS: list[tuple[int, str, Callable[[dbapi.Connection, dict[str, Any]], dict[str, Any] | None]]] = [
    (1, "hapus_dokumentasi_shelter", m001_hapus_dokumentasi_shelter),
    (2, "tabel_proyek_per_baris", m002_tabel_proyek_per_baris),
    (3, "isi_ringkasan_harian", m003_isi_ringkasan_harian),
    (4, "pkhl_zip_dan_lampiran", m004_pkhl_zip_dan_lampiran),
    (5, "jobs", m005_jobs),
    (6, "template_ekspor", m006_template_ekspor),
    (7, "padanan_nama", m007_padanan_nama),
    (8, "absensi_ocr", m008_absensi_ocr),
    (9, "nik_satu_site_satu_jenis", m009_nik_satu_site_satu_jenis),
    (10, "absen_wa", m010_absen_wa),
    (11, "rekap_permintaan", m011_rekap_permintaan),
]


def run_migrations(connect: Callable[[], dbapi.Connection], ctx: dict[str, Any],
                   only_upto: int | None = None) -> list[dict[str, Any]]:
    applied: list[dict[str, Any]] = []
    with connect() as conn:
        conn.execute("""CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL,
            applied_at TEXT NOT NULL, result_json TEXT NOT NULL DEFAULT '{}')""")
        done = {r[0] for r in conn.execute("SELECT version FROM schema_migrations")}
    for version, name, fn in sorted(MIGRATIONS):
        if version in done or (only_upto is not None and version > only_upto):
            continue
        with connect() as conn:  # satu transaksi per migrasi: gagal = tidak tercatat, dicoba lagi saat start berikutnya
            result = fn(conn, ctx) or {}
            conn.execute("INSERT INTO schema_migrations(version,name,applied_at,result_json) VALUES(?,?,?,?)",
                         (version, name, _now(), json.dumps(result, ensure_ascii=False, default=str)))
        log.info("Migrasi %03d %s selesai: %s", version, name, result)
        applied.append({"version": version, "name": name, "result": result})
    return applied


def applied_list(connect: Callable[[], dbapi.Connection]) -> list[dict[str, Any]]:
    with connect() as conn:
        try:
            return [{"version": r[0], "name": r[1], "applied_at": r[2], "result": json.loads(r[3] or "{}")}
                    for r in conn.execute("SELECT version,name,applied_at,result_json FROM schema_migrations ORDER BY version")]
        except dbapi.OperationalError:
            return []
