@echo off
setlocal DisableDelayedExpansion
chcp 65001 >nul
title TTAP 3.2.1 - LOI TAT DESKTOP
cd /d "%~dp0" || goto fail
if not exist "MO-TTAP.cmd" goto fail
if not exist "TTAP\.env" goto setup
set "TTAP_FOLDER=%CD%"
powershell.exe -NoProfile -NonInteractive -Command "$ErrorActionPreference='Stop'; $root=$env:TTAP_FOLDER; $target=Join-Path $root 'MO-TTAP.cmd'; $desktop=[Environment]::GetFolderPath('DesktopDirectory'); $f=Join-Path $desktop 'TTAP 3.2.1.lnk'; $ws=New-Object -ComObject WScript.Shell; if (Test-Path -LiteralPath $f) { if ($ws.CreateShortcut($f).TargetPath -ne $target) { Write-Host 'Da co loi tat cung ten. Hay doi ten loi tat cu roi thu lai.'; exit 1 }; exit 0 }; $link=$ws.CreateShortcut($f); $link.TargetPath=$target; $link.WorkingDirectory=$root; $link.Description='TTAP 3.2.1 + ReLoop'; $link.Save(); if (-not (Test-Path -LiteralPath $f)) { exit 1 }"
if errorlevel 1 goto fail
echo Loi tat TTAP 3.2.1 da san sang tren Desktop.
pause
exit /b 0
:setup
echo Hay chay CAI-MOI.cmd truoc.
:fail
echo Chua tao loi tat. Ban van co the nhap dup MO-TTAP.cmd de chay.
pause
exit /b 1
