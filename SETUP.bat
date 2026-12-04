@echo off
REM ============================================================
REM  One-click setup for the Myntra Ads dashboard.
REM  Double-click this file. It will:
REM   1. check Python and Git
REM   2. install the Python packages and the browser the script uses
REM   3. push this folder to your GitHub repo (from config.json)
REM   4. open Chrome so you can sign in to Myntra Ads once
REM   5. pull all reports, build the dashboard data and publish it
REM   6. schedule the daily update at 09:40
REM ============================================================
setlocal
cd /d "%~dp0"
if not exist logs mkdir logs

echo.
echo [1/6] Checking Python and Git...
python --version >nul 2>&1 || (echo   Python not found. Install it from python.org and tick "Add python.exe to PATH". & goto :fail)
git --version >nul 2>&1 || (echo   Git not found. Install it from git-scm.com/download/win with default options. & goto :fail)
python --version
git --version

echo.
echo [2/6] Installing packages (a few minutes the first time)...
python -m pip install --upgrade pip >nul
python -m pip install -r requirements.txt || goto :fail
python -m playwright install chromium || goto :fail

echo.
echo [3/6] Connecting to GitHub...
for /f "usebackq delims=" %%r in (`python -c "import json;print(json.load(open('config.json'))['github_repo'])"`) do set REPO=%%r
echo   Repo: %REPO%
echo %REPO% | findstr /b "YOUR-" >nul && (echo   Put your GitHub repo in config.json first, e.g. "anika/myntra-ads-dashboard". & goto :fail)
git config user.name >nul 2>&1 || git config user.name "Myntra Ads dashboard"
git config user.email >nul 2>&1 || git config user.email "myntra-dashboard@users.noreply.github.com"
if not exist .git (
  git init -q
  git branch -M main
  git remote add origin https://github.com/%REPO%.git
)
git add -A
git commit -q -m "Myntra Ads dashboard" >nul 2>&1
git branch -M main
echo   A GitHub sign-in window may open now - sign in and click Authorize.
git push -u origin main || goto :fail

echo.
echo [4/6] Sign in to Myntra Ads...
echo   A normal Chrome window will open. Sign in to Myntra Ads, wait for the Additional Reports page,
echo   then CLOSE that Chrome window and press Enter in THIS window.
echo   It then pulls all reports - this takes 10-25 minutes. Leave both windows open.
python fetch_myntra.py --login || goto :fail

echo.
echo [5/6] Building and publishing the dashboard data...
python build_data.py || goto :fail
git add docs/data changes.csv
git commit -q -m "First data load" >nul 2>&1
git push || goto :fail

echo.
echo [6/6] Scheduling the daily update (09:40 every day)...
schtasks /Create /TN "Myntra Ads Dashboard update" /TR "\"%~dp0run_daily.bat\"" /SC DAILY /ST 09:40 /F

echo.
echo ============================================================
echo  All done. Your dashboard: https://%REPO:/=.github.io/%
echo  (open the link shown in GitHub Settings - Pages if this one looks off)
echo ============================================================
pause
exit /b 0

:fail
echo.
echo  Setup stopped. Copy the lines above into the chat with Claude and it will tell you what to do.
pause
exit /b 1
