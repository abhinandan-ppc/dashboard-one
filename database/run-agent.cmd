@echo off
cd /d "%~dp0.."
:loop
node --env-file=.env.database database/relay-agent.mjs
rem Exit code 3: another agent already owns the relay; do not fight it.
if errorlevel 3 exit /b 0
timeout /t 5 /nobreak >nul
goto loop
