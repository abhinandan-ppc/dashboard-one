@echo off
cd /d "%~dp0.."
:loop
node --env-file=.env.database database/relay-agent.mjs >> database\agent.log 2>&1
timeout /t 5 /nobreak >nul
goto loop
