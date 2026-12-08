@echo off
cd /d "%~dp0.."
rem The relay agent is what lets the deployed (Vercel) site reach this database;
rem without it the relay answers "Database host is offline".
start "" /b cmd /c "%~dp0run-agent.cmd"
:loop
node --env-file=.env.database local-gateway/server.mjs >> database\gateway.log 2>&1
timeout /t 5 /nobreak >nul
goto loop
