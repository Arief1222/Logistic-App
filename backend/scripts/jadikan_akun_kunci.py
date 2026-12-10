"""Jadikan satu akun sebagai Relation Officer utama (akun kunci) — dijalankan di server.

Pemakaian (dari folder backend, memakai .env dan database yang sama dengan dashboard):

    python -m scripts.jadikan_akun_kunci              # tampilkan daftar akun
    python -m scripts.jadikan_akun_kunci <username>   # jadikan akun itu Relation Officer + akun kunci

Akun yang dipilih diubah menjadi peran Relation Officer, diaktifkan, dibuka kuncinya, dan menjadi satu-satunya akun kunci.
Anda juga bisa langsung mengganti password-nya (tekan Enter untuk tetap memakai password lama).
Hanya orang yang punya akses ke server yang dapat menjalankan skrip ini.
"""
from __future__ import annotations

import getpass
import sys

import app.main  # noqa: F401  (menyiapkan database & migrasi seperti saat server mulai)
from app.core.database import db, utc_now
from app.domains.auth.service import ROLE_LABELS, ROLE_RELATION_OFFICER, hash_password, password_problem, write_audit


def list_accounts() -> None:
    with db() as conn:
        rows = conn.execute("SELECT username, display_name, role, is_active, is_owner FROM users ORDER BY username").fetchall()
    if not rows:
        print("Belum ada akun. Buka dashboard untuk membuat akun Relation Officer utama.")
        return
    print(f"{'USERNAME':<22}{'NAMA':<26}{'PERAN':<20}{'STATUS':<10}KUNCI")
    for r in rows:
        print(f"{r['username']:<22}{r['display_name'][:24]:<26}{ROLE_LABELS.get(r['role'], r['role']):<20}"
              f"{'Aktif' if r['is_active'] else 'Nonaktif':<10}{'🔑' if r['is_owner'] else ''}")
    print("\nPakai: python -m scripts.jadikan_akun_kunci <username>")


def make_owner(username: str, ask=input, ask_password=getpass.getpass) -> int:
    username = username.strip().lower()
    with db() as conn:
        row = conn.execute("SELECT * FROM users WHERE username=?", (username,)).fetchone()
    if not row:
        print(f"Akun '{username}' tidak ditemukan.\n")
        list_accounts()
        return 1
    role_label = ROLE_LABELS.get(row["role"], row["role"])
    print(f"Akun: {row['display_name']} ({row['username']}) — peran saat ini: {role_label}")
    if ask("Jadikan akun ini Relation Officer utama (akun kunci)? Ketik YA untuk lanjut: ").strip().upper() != "YA":
        print("Dibatalkan.")
        return 1
    new_hash = None
    for _ in range(3):
        new = ask_password("Password baru (Enter = tetap pakai password lama): ")
        if not new:
            break
        if new != ask_password("Ulangi password baru: "):
            print("Password tidak sama. Coba lagi.")
            continue
        problem = password_problem(new, row["username"])
        if problem:
            print(problem + " Coba lagi.")
            continue
        new_hash = hash_password(new)
        break
    else:
        print("Dibatalkan setelah 3 kali percobaan.")
        return 1
    now = utc_now()
    with db() as conn:
        conn.execute("UPDATE users SET is_owner=0, updated_at=? WHERE is_owner=1 AND id<>?", (now, row["id"]))
        conn.execute("""UPDATE users SET role=?, is_active=1, is_owner=1, failed_attempts=0, locked_until='', updated_at=? WHERE id=?""",
                     (ROLE_RELATION_OFFICER, now, row["id"]))
        if new_hash:
            conn.execute("UPDATE users SET password_hash=?, must_change_password=0, password_changed_at=? WHERE id=?", (new_hash, now, row["id"]))
        # Hak akses berubah: sesi lama akun ini harus login ulang.
        conn.execute("DELETE FROM user_sessions WHERE user_id=?", (row["id"],))
        write_audit(conn, {"username": "server-console"}, "owner_set_from_server",
                         {"username": row["username"], "previous_role": role_label, "password_changed": bool(new_hash)})
    print(f"Selesai. '{row['username']}' sekarang Relation Officer utama (🔑 akun kunci). Silakan login ulang di dashboard.")
    return 0


if __name__ == "__main__":
    if len(sys.argv) < 2:
        list_accounts()
        sys.exit(0)
    sys.exit(make_owner(sys.argv[1]))
