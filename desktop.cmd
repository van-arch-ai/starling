@echo off
setlocal
cd /d "%~dp0"
if not exist "desktop\bin\Starling.exe" powershell.exe -NoProfile -File "desktop\build.ps1"
if not exist "desktop\bin\Starling.exe" exit /b 1
if defined STARLING_DESKTOP_URL (
    start "" "desktop\bin\Starling.exe" "%STARLING_DESKTOP_URL%"
    exit /b
)
powershell.exe -NoProfile -File "launch.ps1" -NoBrowser
if errorlevel 1 exit /b 1
if not defined STARLING_PORT set STARLING_PORT=4387
start "" "desktop\bin\Starling.exe" "http://127.0.0.1:%STARLING_PORT%/"
