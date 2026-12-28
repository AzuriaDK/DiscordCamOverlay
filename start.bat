@echo off
chcp 65001 >nul
title Discord Web Overlay
cd /d "%~dp0server"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js mangler. Hent version 18 eller nyere fra https://nodejs.org
  pause
  exit /b 1
)
set "MANGLER="
if not exist node_modules\@mediapipe\tasks-vision set "MANGLER=1"
if not exist node_modules\three set "MANGLER=1"
if defined MANGLER (
  echo Installerer pakker. Det sker kun foerste gang og efter stoerre opdateringer ...
  call npm install --no-fund --no-audit
  if errorlevel 1 (
    echo Installationen fejlede. Se fejlen ovenfor.
    pause
    exit /b 1
  )
)
node server.js
pause
