@echo off
setlocal
cd /d "%~dp0"
powershell.exe -NoProfile -File "%~dp0launch.ps1" -StopService
if errorlevel 1 pause
