@echo off
REM Daily update: pull team edits, fetch Myntra Ads data, rebuild the dashboard data, publish to GitHub.
cd /d "%~dp0"
if not exist logs mkdir logs
set LOG=logs\run.log

echo ===== %date% %time% ===== >> "%LOG%"
REM Tell the minimum-CPC guard a daily run is in progress (it skips while this file exists).
echo %date% %time% > logs\daily.lock

REM After waking from sleep the internet can take a minute or two: wait up to ~3 min for it.
set /a NET=0
:waitnet
ping -n 1 advertising.myntra.com >nul 2>&1
if not errorlevel 1 goto netok
set /a NET+=1
if %NET% GEQ 12 goto netok
timeout /t 15 /nobreak >nul
goto waitnet
:netok

REM If the minimum-CPC guard is mid-run it holds the browser profile: wait up to 10 min for it to finish.
set /a WAITG=0
:waitguard
if not exist logs\guard.lock goto guardok
set /a WAITG+=1
if %WAITG% GEQ 20 goto guardok
echo Waiting for the minimum-CPC guard to finish... >> "%LOG%"
timeout /t 30 /nobreak >nul
goto waitguard
:guardok

git pull --rebase --autostash >> "%LOG%" 2>&1
python fetch_myntra.py >> "%LOG%" 2>&1
if errorlevel 1 (
  echo Fetch failed - retrying once in 2 minutes. >> "%LOG%"
  timeout /t 120 /nobreak >nul
  python fetch_myntra.py >> "%LOG%" 2>&1
  if errorlevel 1 echo Fetch failed again - publishing with the last good data. >> "%LOG%"
)
python build_data.py >> "%LOG%" 2>&1
if errorlevel 1 (
  echo Build failed - nothing published. >> "%LOG%"
  del logs\daily.lock >nul 2>&1
  exit /b 1
)
git add -A >> "%LOG%" 2>&1
git commit -m "Daily data update %date%" >> "%LOG%" 2>&1
git push >> "%LOG%" 2>&1
del logs\daily.lock >nul 2>&1
echo Done. >> "%LOG%"
