@echo off
setlocal DisableDelayedExpansion
title Glassbox Features
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -File "%~dp0launch.ps1" -Features
if errorlevel 1 (
    pause
    exit /b 1
)
exit /b 0
