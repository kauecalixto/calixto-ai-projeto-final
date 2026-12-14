@echo off
setlocal
if defined CALIXTO_NODE (
  set ELECTRON_RUN_AS_NODE=1
  "%CALIXTO_NODE%" "%~dp0calixto.mjs" %*
) else (
  node "%~dp0calixto.mjs" %*
)
exit /b %ERRORLEVEL%
