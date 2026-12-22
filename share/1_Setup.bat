@echo off
title Smart Greenhouse - Setup
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0greenhouse.ps1" -Action setup %*
echo.
pause
