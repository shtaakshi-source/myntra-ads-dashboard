@echo off
REM Creates (or replaces) the Windows scheduled task that runs the minimum-CPC check every 2 hours
REM (00:50, 02:50, 04:50 ... 22:50 - clear of the 09:40 daily dashboard run). Double-click once.
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$a = New-ScheduledTaskAction -Execute '%~dp0run_floor_guard.bat' -WorkingDirectory '%~dp0'; $t = New-ScheduledTaskTrigger -Once -At 00:50 -RepetitionInterval (New-TimeSpan -Hours 2) -RepetitionDuration (New-TimeSpan -Days 3650); $s = New-ScheduledTaskSettingsSet -StartWhenAvailable -WakeToRun -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 30); Register-ScheduledTask -TaskName 'Myntra Ads minimum CPC guard' -Action $a -Trigger $t -Settings $s -Force | Out-Null; Get-ScheduledTask -TaskName 'Myntra Ads minimum CPC guard' | Get-ScheduledTaskInfo | Format-List LastRunTime, NextRunTime"
if errorlevel 1 (
  echo Could not create the task with PowerShell - falling back to the basic schedule.
  schtasks /Create /TN "Myntra Ads minimum CPC guard" /TR "\"%~dp0run_floor_guard.bat\"" /SC HOURLY /MO 2 /ST 00:50 /F
)
echo.
echo Running the first check now...
schtasks /Run /TN "Myntra Ads minimum CPC guard"
echo.
echo Scheduled every 2 hours. Results: logs\floor_guard.log  (bids raised: logs\floor_guard.csv)
echo To stop it:   schtasks /Delete /TN "Myntra Ads minimum CPC guard" /F
pause
