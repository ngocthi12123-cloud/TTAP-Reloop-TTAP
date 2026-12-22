@echo off
setlocal DisableDelayedExpansion
chcp 65001 >nul
title TTAP 3.2.1 + RELOOP - GIU CUA SO NAY MO
cd /d "%~dp0TTAP" || goto missing
set "PATH=%ProgramFiles%\nodejs;%LOCALAPPDATA%\Microsoft\WinGet\Links;%PATH%"
if not exist "khoi-dong\khoi-dong.cjs" goto missing
if not exist ".env" goto setup
node.exe "khoi-dong\khoi-dong.cjs"
if errorlevel 1 goto fail
exit /b 0
:setup
echo Chua co cau hinh. Hay mo CAI-MOI.cmd o cung thu muc voi MO-TTAP.cmd truoc.
goto fail
:missing
echo Hay giai nen ca goi ZIP. Can giu MO-TTAP.cmd canh thu muc TTAP.
:fail
pause
exit /b 1
