@echo off
cd /d "%~dp0"

if not exist node_modules (
  echo [bdo-lfp] Install dependency...
  call npm.cmd install --no-fund --no-audit
  if errorlevel 1 (
    echo [bdo-lfp] npm install gagal. Pastikan Node.js sudah terpasang dan internet aktif.
    pause
    exit /b 1
  )
)

:loop
node src\index.js
echo.
echo [bdo-lfp] Bot berhenti. Restart dalam 5 detik... (Ctrl+C untuk stop)
timeout /t 5 /nobreak >nul
goto loop
