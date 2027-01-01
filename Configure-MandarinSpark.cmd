@echo off
setlocal
title MandarinSpark - Local services
node.exe "%LOCALAPPDATA%\MandarinSpark\service-config.cjs" Setup
if errorlevel 1 pause
