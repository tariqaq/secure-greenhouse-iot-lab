@echo off
title Smart Greenhouse - Stop
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0greenhouse.ps1" -Action stop %*
echo.
pause
