@echo off
setlocal DisableDelayedExpansion
chcp 65001 >nul
title TTAP 3.2.1 - CAI LAN DAU
cd /d "%~dp0TTAP" || goto missing
set "PATH=%ProgramFiles%\nodejs;%LOCALAPPDATA%\Microsoft\WinGet\Links;%PATH%"
if not exist "scripts\cai-moi.mjs" goto missing
if not exist "package-lock.json" goto missing
if not exist "apps\customer\package-lock.json" goto missing
if not exist "apps\driver\package-lock.json" goto missing
if not exist "khoi-dong\khoi-dong.cjs" goto missing
if exist ".env" goto existing
if defined DATABASE_URL goto custom
if defined TEST_DATABASE_URL goto custom
if /I "%NODE_ENV%"=="production" goto custom
node.exe -e "const [x,y]=process.versions.node.split('.').map(Number); if(x<22 || (x===22 && y<12)) process.exit(1)"
if errorlevel 1 goto nodeerror
echo TTAP 3.2.1 - Cai rieng vao thu muc sau
echo "%CD%"
echo Du lieu cua phien ban cu duoc giu nguyen.
echo [1/4] Cai may chu, ReLoop va hai trang quan tri...
call npm.cmd ci --include=dev --prefer-offline --no-audit --no-fund
if errorlevel 1 goto npmerror
echo [2/4] Cai TTAP khach hang...
pushd "apps\customer" || goto missing
call npm.cmd ci --include=dev --prefer-offline --no-audit --no-fund
if errorlevel 1 goto npmerror
popd
echo [3/4] Cai TTAP Driver...
pushd "apps\driver" || goto missing
call npm.cmd ci --include=dev --prefer-offline --no-audit --no-fund
if errorlevel 1 goto npmerror
popd
:db
echo [4/4] Tao du lieu mau TTAP trong co so du lieu rieng...
node.exe --import tsx scripts\cai-moi.mjs
if not errorlevel 1 goto success
if exist ".env" goto existing
choice /C YN /N /M "Nhap lai thong tin PostgreSQL? [Y/N] "
if errorlevel 2 goto fail
if errorlevel 1 goto db
goto fail
:success
echo.
echo CAI DAT XONG - TTAP 3.2.1
echo Hay nhap dup MO-TTAP.cmd de mo ca hai ung dung.
echo Tuy chon TAO-LOI-TAT.cmd de them TTAP 3.2.1 ra Desktop.
echo Giu nguyen thu muc nay. Khong chia se tep .env.
pause
exit /b 0
:existing
echo Thu muc nay da co cau hinh. Giu nguyen du lieu. Mo MO-TTAP.cmd de chay lai.
pause
exit /b 0
:missing
echo Hay giai nen TOAN BO goi ZIP vao thu muc rieng truoc khi cai.
goto fail
:nodeerror
echo Hay cai Node.js 24 LTS va mo lai tep nay.
goto fail
:custom
echo May dang dat san bien ket noi hoac NODE_ENV=production. Dung de tranh ket noi nham.
goto fail
:npmerror
echo Chua tai du thu vien. Kiem tra Internet, Node.js va thong bao npm phia tren.
:fail
echo Chua cai xong. Khong chay setup hay db:seed.
pause
exit /b 1
