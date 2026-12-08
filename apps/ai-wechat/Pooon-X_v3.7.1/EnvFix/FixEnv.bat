@echo off
setlocal
rem Pooon-X Environment Repair - double-click entry (auto UAC elevation)
rem This file MUST stay pure ASCII (no Chinese, no BOM).

net session >nul 2>&1
if %errorlevel% neq 0 (
    powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
    exit /b
)

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0env_fix.ps1"