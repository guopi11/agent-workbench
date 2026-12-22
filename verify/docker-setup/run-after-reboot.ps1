# Run by the one-time scheduled task "AgentDockerSetup" at the next logon (highest privileges):
# step 2 (kernel + WSL2 default) then step 3 (import Ubuntu, install Docker), then removes the task.
# Result: run-after-reboot.log  (ASCII only)
$here = $PSScriptRoot
$log = Join-Path $here 'run-after-reboot.log'
Set-Content $log "start $(Get-Date -Format s)"
function Log($s) { Add-Content $log $s }

$pending = Test-Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Component Based Servicing\RebootPending'
if ($pending) { Log 'reboot still pending, will try again next logon'; exit 0 }

# wait for the network (apt needs the mirror), up to 3 minutes
for ($i = 0; $i -lt 36; $i++) {
  try { Invoke-WebRequest -UseBasicParsing -Uri 'https://mirrors.tuna.tsinghua.edu.cn/' -TimeoutSec 5 | Out-Null; break } catch { Start-Sleep -Seconds 5 }
}
Log "network wait loops=$i"

& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $here '2-after-reboot-admin.ps1')
Log "step2: $((Get-Content (Join-Path $here '2-after-reboot-admin.log')) -join ' | ')"
& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $here '3-install-docker.ps1')
$ok = Select-String -Path (Join-Path $here '3-install-docker.log') -Pattern 'INSTALL_OK' -Quiet
Log "step3 ok=$ok"
if ($ok) {
  Unregister-ScheduledTask -TaskName 'AgentDockerSetup' -Confirm:$false
  Log 'task removed'
}
Log "end $(Get-Date -Format s)"
