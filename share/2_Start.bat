@echo off
title Smart Greenhouse - Start
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0greenhouse.ps1" -Action start %*
echo.
pause
