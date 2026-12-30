@echo off
"%ProgramFiles%\PowerShell\7\pwsh.exe" -NoLogo -NoProfile -File "%~dp0start-mac-preview.ps1" -Connect
if errorlevel 1 pause
