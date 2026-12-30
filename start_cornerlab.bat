@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0start_cornerlab.ps1"
if %ERRORLEVEL% NEQ 0 pause
