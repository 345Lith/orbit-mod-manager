@echo off
setlocal
set "APP_DIR=C:\Users\emili\.gemini\antigravity\scratch\ckan-modern"
set "URL=http://127.0.0.1:3847"

powershell -NoProfile -Command "try { $r = Invoke-WebRequest -UseBasicParsing -Uri '%URL%/api/status' -TimeoutSec 1; exit 0 } catch { exit 1 }" >nul 2>&1
if errorlevel 1 (
    start "" /B node "%APP_DIR%\server.js"
    timeout /t 1 /nobreak >nul
)

set "EDGE=%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
if not exist "%EDGE%" set "EDGE=%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"
set "CHROME=%ProgramFiles%\Google\Chrome\Application\chrome.exe"

if exist "%EDGE%" (
    start "" "%EDGE%" --app=%URL% --window-size=1320,840
) else if exist "%CHROME%" (
    start "" "%CHROME%" --app=%URL% --window-size=1320,840
) else (
    start "" "%URL%"
)
