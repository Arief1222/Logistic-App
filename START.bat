@echo off
setlocal
cd /d "%~dp0"
if not exist "backend\START.bat" (
    echo [GAGAL] backend\START.bat tidak ditemukan.
    echo Pastikan START.bat berada di folder utama proyek.
    pause
    exit /b 1
)
call "backend\START.bat"
