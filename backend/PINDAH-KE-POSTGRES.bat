@echo off
setlocal EnableExtensions
cd /d "%~dp0"
title Dokumentasi Shelter - Pindah data ke PostgreSQL (V61)

echo ============================================================
echo  PINDAHKAN DATA LAMA (data\shelter.db) KE POSTGRESQL
echo ============================================================
echo  - Hentikan server dulu (tutup jendela START.bat).
echo  - File shelter.db TIDAK diubah atau dihapus.
echo  - Isi DATABASE_URL di .env harus sudah benar.
echo.
if not exist ".venv\Scripts\python.exe" (
    echo [GAGAL] Jalankan START.bat sekali dulu untuk memasang dependensi.
    pause
    exit /b 1
)
".venv\Scripts\python.exe" -m scripts.pindah_sqlite_ke_postgres %*
echo.
pause
