# Register the one-time logon task (administrator). Usage: register-task.ps1 -User <DOMAIN\name>
# Result: register-task.log  (ASCII only)
param([Parameter(Mandatory)][string]$User)
$log = Join-Path $PSScriptRoot 'register-task.log'
try {
  $script = Join-Path $PSScriptRoot 'run-after-reboot.ps1'
  $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$script`""
  $trigger = New-ScheduledTaskTrigger -AtLogOn -User $User
  $principal = New-ScheduledTaskPrincipal -UserId $User -LogonType Interactive -RunLevel Highest
  $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Hours 1)
  Register-ScheduledTask -TaskName 'AgentDockerSetup' -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null
  "REGISTERED for $User" | Set-Content $log
} catch {
  "ERROR $($_.Exception.Message)" | Set-Content $log
}
