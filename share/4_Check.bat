@echo off
title Smart Greenhouse - Check
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0greenhouse.ps1" -Action check %*
echo.
pause
