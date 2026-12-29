@echo off
setlocal
cd /d "%~dp0.."
node terminal\preview.mjs --connect
if errorlevel 1 pause
