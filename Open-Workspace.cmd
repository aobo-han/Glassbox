@echo off
setlocal DisableDelayedExpansion
title Glassbox Workspace
set "projectDir=%~dp0."
if not "%~1"=="" set "projectDir=%~f1"
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -File "%~dp0launch.ps1" -Features -Folder "%projectDir%"
if errorlevel 1 (
    pause
    exit /b 1
)
exit /b 0
