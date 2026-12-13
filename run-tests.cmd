@echo off
rem 薄包装：真正的逻辑在 run-tests.ps1（PowerShell 才能逐段 Tee 输出到 evidence\final.txt）
setlocal
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0run-tests.ps1"
exit /b %ERRORLEVEL%
