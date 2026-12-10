"""Pemulihan password akun kunci (Relation Officer utama).

Jalankan di server, dari folder backend (memakai .env dan database yang sama dengan dashboard):

    python -m scripts.reset_owner_password

Skrip meminta password baru dua kali, membuka kunci akun, dan mengeluarkan semua sesi akun kunci.
Hanya orang yang punya akses ke server yang dapat menjalankan skrip ini.
"""
from __future__ import annotations

import getpass
import sys

import app.main  # noqa: F401  (menyiapkan database & migrasi seperti saat server mulai)
from app.core.database import db, utc_now
from app.domains.auth.service import hash_password, password_problem, write_audit


def run() -> int:
    with db() as conn:
        owner = conn.execute("SELECT * FROM users WHERE is_owner=1").fetchone()
    if not owner:
        print("Belum ada akun kunci. Buka dashboard untuk membuat akun Relation Officer utama.")
        return 1
    print(f"Akun kunci: {owner['display_name']} (username: {owner['username']})")
    for _ in range(3):
        new = getpass.getpass("Password baru: ")
        again = getpass.getpass("Ulangi password baru: ")
        if new != again:
            print("Password tidak sama. Coba lagi.\n")
            continue
        problem = password_problem(new, owner["username"])
        if problem:
            print(problem + " Coba lagi.\n")
            continue
        now = utc_now()
        with db() as conn:
            conn.execute("""UPDATE users SET password_hash=?, must_change_password=0, failed_attempts=0, locked_until='',
                is_active=1, pending_activation=0, password_changed_at=?, updated_at=? WHERE id=?""", (hash_password(new), now, now, owner["id"]))
            conn.execute("DELETE FROM user_sessions WHERE user_id=?", (owner["id"],))
            write_audit(conn, {"username": "server-console"}, "owner_password_recovered", {"username": owner["username"]})
        print(f"Password akun kunci '{owner['username']}' berhasil diganti. Silakan login di dashboard.")
        return 0
    print("Dibatalkan setelah 3 kali percobaan.")
    return 1


if __name__ == "__main__":
    sys.exit(run())
