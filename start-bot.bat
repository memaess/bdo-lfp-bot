@echo off
cd /d "%~dp0"

if not exist node_modules (
  echo [bdo-lfp] Installing dependencies...
  call npm.cmd install --no-fund --no-audit
  if errorlevel 1 (
    echo [bdo-lfp] npm install failed. Check that Node.js is installed and you are online.
    pause
    exit /b 1
  )
)

:loop
node src\index.js
echo.
echo [bdo-lfp] Bot stopped. Restarting in 5 seconds... (Ctrl+C to quit)
timeout /t 5 /nobreak >nul
goto loop
