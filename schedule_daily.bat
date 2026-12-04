@echo off
REM Creates a Windows scheduled task that runs run_daily.bat every morning at 09:40.
REM Run this once (double-click). The task runs while you are logged in to this PC.
cd /d "%~dp0"
schtasks /Create /TN "Myntra Ads Dashboard update" /TR "\"%~dp0run_daily.bat\"" /SC DAILY /ST 09:40 /F
echo.
echo Scheduled. To run it now:   schtasks /Run /TN "Myntra Ads Dashboard update"
echo To remove it:               schtasks /Delete /TN "Myntra Ads Dashboard update" /F
pause
