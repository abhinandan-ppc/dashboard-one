@echo off
cd /d "%~dp0.."
:loop
node --env-file=.env.database local-gateway/server.mjs >> database\gateway.log 2>&1
timeout /t 5 /nobreak >nul
goto loop
