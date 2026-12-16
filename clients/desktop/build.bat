@echo off
rem JD Media Server app for Windows: installs, builds the installer, signs it with your certificate.
rem Run from this folder:  .\build.bat
call npm install || exit /b 1
call npx electron-builder --win nsis --x64 || exit /b 1
echo.
echo Done. Signed installer:
dir /b dist\*.exe
