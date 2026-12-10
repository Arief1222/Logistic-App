"""V61 — Pindahkan data lama (data/shelter.db, SQLite) ke PostgreSQL.

Pemakaian (dari folder backend, .env sudah berisi DATABASE_URL):

    python -m scripts.pindah_sqlite_ke_postgres                 # baca data/shelter.db
    python -m scripts.pindah_sqlite_ke_postgres D:\\lama\\shelter.db
    python -m scripts.pindah_sqlite_ke_postgres --timpa         # database PostgreSQL sudah berisi data → ganti isinya
    python -m scripts.pindah_sqlite_ke_postgres --cek           # hanya cek koneksi & apakah data lama perlu dipindahkan

Langkah: struktur tabel dibuat otomatis → seluruh isi SQLite disalin (satu transaksi; gagal = tidak ada yang berubah)
→ migrasi versi ini dijalankan → laporan: jumlah baris, NIK ganda di Master Data, NIK yang dipakai di lebih dari satu site
di proyek, dan baris lama yang tidak punya pasangan (kunci tamu). File SQLite TIDAK diubah atau dihapus.
"""
from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parents[1]  # folder backend/
sys.path.insert(0, str(HERE))
os.chdir(HERE)

from dotenv import load_dotenv  # noqa: E402

load_dotenv(HERE / ".env")
os.environ["SCHEDULER_ENABLED"] = "false"  # jangan jalankan tugas terjadwal dari skrip ini


def _employees(conn) -> int:
    try:
        return conn.execute("SELECT COUNT(*) FROM employees").fetchone()[0]
    except Exception:
        return 0


def cek(hint: bool = True) -> int:
    from app.core import dbcompat

    try:
        url = dbcompat.database_url()
    except RuntimeError as exc:
        print(f"[GAGAL] {exc}")
        return 2
    try:
        with dbcompat.connect_direct() as conn:
            ver = conn.execute("SHOW server_version").fetchone()[0]
            n = _employees(conn)
    except Exception as exc:
        safe = url.split("@")[-1]
        print(f"[GAGAL] Tidak bisa terhubung ke PostgreSQL ({safe}): {str(exc).splitlines()[0]}")
        print("        Pastikan PostgreSQL berjalan dan DATABASE_URL di .env benar.")
        return 3
    print(f"[OK] PostgreSQL {ver} terhubung. Karyawan di database: {n}.")
    data_dir = Path(os.getenv("DATA_DIR", HERE / "data")).resolve()
    old = data_dir / "shelter.db"
    if hint and old.is_file() and n == 0:
        print(f"[PERHATIAN] Ditemukan data lama {old} tetapi database PostgreSQL masih kosong.")
        print("            Jalankan PINDAH-KE-POSTGRES.bat (atau: python -m scripts.pindah_sqlite_ke_postgres) untuk memindahkan data.")
    return 0


def main_cli() -> int:
    ap = argparse.ArgumentParser(description="Pindahkan data SQLite lama ke PostgreSQL.")
    ap.add_argument("sqlite", nargs="?", help="lokasi shelter.db (bawaan: DATA_DIR/shelter.db)")
    ap.add_argument("--timpa", action="store_true", help="ganti isi database PostgreSQL walau sudah berisi data")
    ap.add_argument("--cek", action="store_true", help="hanya cek koneksi")
    args = ap.parse_args()
    if args.cek:
        return cek()
    rc = cek(hint=False)
    if rc:
        return rc
    data_dir = Path(os.getenv("DATA_DIR", HERE / "data")).resolve()
    src = Path(args.sqlite).resolve() if args.sqlite else data_dir / "shelter.db"
    if not src.is_file():
        print(f"[GAGAL] File SQLite tidak ditemukan: {src}")
        return 4

    print("Menyiapkan struktur tabel PostgreSQL …")
    import app.main  # noqa: F401  (menyiapkan database & migrasi seperti saat server mulai)
    from app.core import migrations as _migrations
    from app.core.config import DATA_DIR, UPLOAD_DIR
    from app.core.database import db
    from app.domains.backup import pg_backup
    from app.domains.projects import store as project_store

    with db() as conn:
        n = _employees(conn)
    if n and not args.timpa:
        print(f"[BERHENTI] Database PostgreSQL sudah berisi {n} karyawan. Tambahkan --timpa untuk mengganti seluruh isinya"
              " (buat cadangan dulu dari dashboard).")
        return 5

    print(f"Menyalin {src} → PostgreSQL …")
    with db() as conn:
        rep = pg_backup.import_sqlite(conn, src, progress=lambda m: print("  ", m))
    _migrations.run_migrations(db, {"data_dir": DATA_DIR, "upload_dir": UPLOAD_DIR})
    with db() as conn:
        project_store.relink(conn)
        rules = project_store.nik_rule_report(conn)

    print()
    print(f"[SELESAI] {rep['rows']} baris dari {len(rep['tables'])} tabel dipindahkan.")
    for t, c in sorted(rep["tables"].items()):
        if c:
            print(f"   {t:32} {c:>8}")
    if rep["skipped_tables"]:
        print("   Tabel lama yang tidak dipakai lagi (dilewati):", ", ".join(rep["skipped_tables"]))
    if rep["adjusted_values"]:
        print(f"   {rep['adjusted_values']} nilai disesuaikan tipenya (mis. angka yang tersimpan sebagai teks).")
    if rep["orphans"]:
        print("[PERHATIAN] Baris lama tanpa pasangan (dibiarkan, tidak dihapus):")
        for o in rep["orphans"]:
            print(f"   {o['table']}: {o['rows']} baris")
    if not rep["nik_unique"]:
        print("[PERHATIAN] Master Data masih berisi NIK ganda. Gabungkan di dashboard: Master Data → NIK ganda.")
        print("            Setelah semua digabung, kunci 1 NIK = 1 karyawan aktif otomatis.")
        for d in rep["nik_duplicates"][:30]:
            print(f"   NIK {d['nik']} ({d['count']}x): {d['names']}")
    if rules["multi_site"]:
        print(f"[INFO] {len(rules['multi_site'])} NIK sudah tercatat di proyek lebih dari satu site (data lama, tidak diubah).")
        print("       Mulai V61 NIK baru di proyek hanya diterima di site sesuai Master Data.")
        for d in rules["multi_site"][:30]:
            print(f"   NIK {d['nik']} {d['name']}: {', '.join(d['sites'])}")
    if rules["multi_type"]:
        print(f"[INFO] {len(rules['multi_type'])} NIK punya lebih dari satu jenis kerja di satu proyek (selain PHL→Reguler).")
        for d in rules["multi_type"][:30]:
            print(f"   NIK {d['nik']} {d['name']} ({d['site']}): {' + '.join(d['jenis'])}")
    print()
    print("File SQLite lama tidak diubah. Simpan sebagai arsip; server V61 hanya memakai PostgreSQL.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main_cli())
