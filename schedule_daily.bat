@echo off
REM Creates (or replaces) the Windows scheduled task that runs run_daily.bat every morning at 09:40.
REM If the PC was off or asleep at 09:40, the task runs as soon as it is back on. Double-click once.
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$a = New-ScheduledTaskAction -Execute '%~dp0run_daily.bat' -WorkingDirectory '%~dp0'; $t = New-ScheduledTaskTrigger -Daily -At 09:40; $s = New-ScheduledTaskSettingsSet -StartWhenAvailable -WakeToRun -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Hours 2); Register-ScheduledTask -TaskName 'Myntra Ads Dashboard update' -Action $a -Trigger $t -Settings $s -Force | Out-Null; Get-ScheduledTask -TaskName 'Myntra Ads Dashboard update' | Get-ScheduledTaskInfo | Format-List LastRunTime, NextRunTime"
if errorlevel 1 (
  echo Could not create the task with PowerShell - falling back to the basic schedule.
  schtasks /Create /TN "Myntra Ads Dashboard update" /TR "\"%~dp0run_daily.bat\"" /SC DAILY /ST 09:40 /F
)
echo.
echo Scheduled daily at 09:40 (runs later if the PC was off). To run it now:   schtasks /Run /TN "Myntra Ads Dashboard update"
echo To remove it:   schtasks /Delete /TN "Myntra Ads Dashboard update" /F
pause
