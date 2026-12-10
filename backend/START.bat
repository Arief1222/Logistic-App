@echo off
setlocal EnableExtensions
cd /d "%~dp0"
title Monitoring Center - START

echo ============================================================
echo  MONITORING CENTER 2.0 - INSTALASI DAN MENJALANKAN SERVER
echo ============================================================
echo.

REM Pilih Python yang kompatibel dengan dependensi proyek.
set "PY_CMD="
set "PY_VER="

where py >nul 2>&1
if not errorlevel 1 (
    py -3.13 --version >nul 2>&1
    if not errorlevel 1 (
        set "PY_CMD=py -3.13"
        set "PY_VER=Python 3.13"
    )
    if not defined PY_CMD (
        py -3.12 --version >nul 2>&1
        if not errorlevel 1 (
            set "PY_CMD=py -3.12"
            set "PY_VER=Python 3.12"
        )
    )
)

if not defined PY_CMD (
    echo [GAGAL] Python 3.12 atau 3.13 tidak ditemukan.
    echo.
    echo Instal Python 3.12/3.13 64-bit dari:
    echo https://www.python.org/downloads/
    echo Saat instalasi, centang "Add python.exe to PATH".
    echo Setelah selesai, jalankan START.bat ini kembali.
    echo.
    pause
    exit /b 1
)

echo [OK] Menggunakan %PY_VER%.
echo.

if not exist ".venv\Scripts\python.exe" (
    echo [1/5] Membuat virtual environment...
    %PY_CMD% -m venv .venv
    if errorlevel 1 goto :venv_error
) else (
    echo [1/5] Virtual environment ditemukan.
)

echo.
echo [2/5] Memperbarui pip...
".venv\Scripts\python.exe" -m pip install --upgrade pip
if errorlevel 1 goto :pip_error

echo.
echo [3/5] Memasang seluruh dependensi...
".venv\Scripts\python.exe" -m pip install -r requirements.txt
if errorlevel 1 goto :deps_error

echo.
echo [4/5] Memeriksa konfigurasi...
if not exist ".env" (
    if exist ".env.example" (
        copy /Y ".env.example" ".env" >nul
        echo File .env dibuat dari .env.example.
        echo Silakan isi konfigurasi/API key bila fitur terkait digunakan.
    ) else (
        echo [PERINGATAN] .env.example tidak ditemukan.
    )
) else (
    echo File .env yang sudah ada dipertahankan.
)

".venv\Scripts\python.exe" -c "import uvicorn, fastapi; print('Dependensi inti OK')"
if errorlevel 1 goto :deps_error

echo.
echo Memeriksa database PostgreSQL (V61)...
".venv\Scripts\python.exe" -m scripts.pindah_sqlite_ke_postgres --cek
if errorlevel 1 goto :db_error

echo.
echo [5/5] Menjalankan Monitoring Center...
if not exist "..\frontend\dist\index.html" (
    echo [PERINGATAN] Folder frontend\dist tidak ditemukan. API tetap berjalan, tetapi tampilan belum tersedia.
    echo Build frontend dulu: cd frontend ^&^& npm install ^&^& npm run build
)
echo Aplikasi: http://127.0.0.1:8000/
echo Untuk menghentikan server tekan CTRL+C.
echo ============================================================
echo.
".venv\Scripts\python.exe" -m uvicorn app.main:app --host 127.0.0.1 --port 8000
if errorlevel 1 (
    echo.
    echo [GAGAL] Server berhenti atau tidak dapat dijalankan.
    echo Periksa pesan error di atas.
    pause
    exit /b 1
)
goto :eof

:venv_error
echo.
echo [GAGAL] Pembuatan virtual environment gagal.
goto :fail
:pip_error
echo.
echo [GAGAL] Pembaruan pip gagal.
goto :fail
:deps_error
echo.
echo [GAGAL] Instalasi dependensi gagal.
echo Periksa koneksi internet dan pesan error di atas.
goto :fail
:db_error
echo.
echo [GAGAL] Database PostgreSQL belum siap.
echo  1. Instal PostgreSQL 16 untuk Windows: https://www.postgresql.org/download/windows/
echo  2. Buat database & pengguna, contoh di SQL Shell (psql):
echo       CREATE USER shelter WITH PASSWORD 'katasandi';
echo       CREATE DATABASE shelter OWNER shelter;
echo  3. Isi DATABASE_URL di file .env, contoh:
echo       DATABASE_URL=postgresql://shelter:katasandi@localhost:5432/shelter
echo  4. Jalankan START.bat lagi. Data lama (data\shelter.db) dipindah dengan PINDAH-KE-POSTGRES.bat.
goto :fail
:fail
echo.
echo Tidak ada file database atau data karyawan yang dihapus.
pause
exit /b 1
