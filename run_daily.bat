@echo off
REM Daily update: pull team edits, fetch Myntra Ads data, rebuild the dashboard data, publish to GitHub.
cd /d "%~dp0"
if not exist logs mkdir logs
set LOG=logs\run.log

echo ===== %date% %time% ===== >> "%LOG%"
git pull --rebase --autostash >> "%LOG%" 2>&1
python fetch_myntra.py >> "%LOG%" 2>&1
if errorlevel 1 (
  echo Fetch failed - publishing with the last good data. >> "%LOG%"
)
python build_data.py >> "%LOG%" 2>&1
if errorlevel 1 (
  echo Build failed - nothing published. >> "%LOG%"
  exit /b 1
)
git add docs/data changes.csv >> "%LOG%" 2>&1
git commit -m "Daily data update %date%" >> "%LOG%" 2>&1
git push >> "%LOG%" 2>&1
echo Done. >> "%LOG%"
