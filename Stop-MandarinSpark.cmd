@echo off
setlocal
title MandarinSpark Local
if exist "%LOCALAPPDATA%\MandarinSpark\run.cjs" (
  echo Stop local servers>"%LOCALAPPDATA%\MandarinSpark\stop-request.txt"
)
