@echo off
setlocal
cd /d "%~dp0"

echo Starting OCPP monitor, CSMS server, and charger client...
start "OCPP Output Centre" cmd /k "npm run demo:monitor"
timeout /t 1 /nobreak >nul
start "OCPP CSMS Server" cmd /k "set OCPP_MONITOR=1&& npm run demo:server"
timeout /t 2 /nobreak >nul
start "OCPP Charger Client" cmd /k "set OCPP_MONITOR=1&& npm run demo:client"

endlocal
