@echo off
setlocal
cd /d "%~dp0"
title MandarinSpark Local
node.exe "%LOCALAPPDATA%\MandarinSpark\run.cjs"
if errorlevel 1 goto failed
exit /b 0
:failed
echo Unable to start MandarinSpark. Check the messages above.
pause
exit /b 1
