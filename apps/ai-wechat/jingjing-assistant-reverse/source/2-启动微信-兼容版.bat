@echo off
chcp 65001 >nul
set "__COMPAT_LAYER=~ ARM64WOWONAMD64"
set "WX=C:\Program Files\Tencent\WeChat\WeChat.exe"
if not exist "%WX%" set "WX=C:\Program Files (x86)\Tencent\WeChat\WeChat.exe"
if exist "%WX%" (
  start "" "%WX%"
  echo [OK] WeChat started, please scan QR code to login.
) else (
  echo [ERROR] WeChat.exe not found. Please tell me the install path.
  pause
)
