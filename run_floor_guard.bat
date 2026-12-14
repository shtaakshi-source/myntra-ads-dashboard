@echo off
REM Raises any Myntra Ads bid that is below the minimum CPC. Run by Task Scheduler every 2 hours.
cd /d "%~dp0"
if not exist logs mkdir logs
python floor_guard.py >> logs\floor_guard_console.log 2>&1
