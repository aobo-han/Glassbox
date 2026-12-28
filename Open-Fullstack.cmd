@echo off
setlocal DisableDelayedExpansion
title Glassbox - Open trusted full-stack project
if "%~1"=="" (
    "%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -STA -File "%~dp0launch.ps1" -Fullstack
) else (
    "%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -STA -File "%~dp0launch.ps1" -Fullstack -Folder "%~1"
)
if errorlevel 1 (
    pause
    exit /b 1
)
exit /b 0
