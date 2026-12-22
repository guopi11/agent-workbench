# Step 1 (administrator): enable "Windows Subsystem for Linux" and "Virtual Machine Platform".
# A reboot is required afterwards. Safe to re-run. Result: 1-enable-wsl.log
# (ASCII only: Windows PowerShell 5.1 reads BOM-less files as ANSI.)
$log = Join-Path $PSScriptRoot '1-enable-wsl.log'
$lines = @("start $(Get-Date -Format s)")
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) { 'NOT_ADMIN' | Set-Content $log; exit 1 }
$needRestart = $false
try {
  foreach ($f in 'Microsoft-Windows-Subsystem-Linux', 'VirtualMachinePlatform') {
    $state = (Get-WindowsOptionalFeature -Online -FeatureName $f).State
    if ($state -eq 'Enabled') { $lines += "$f already enabled"; continue }
    $r = Enable-WindowsOptionalFeature -Online -FeatureName $f -All -NoRestart
    $lines += "$f enabled, restartNeeded=$($r.RestartNeeded)"
    if ($r.RestartNeeded) { $needRestart = $true }
  }
  $lines += $(if ($needRestart) { 'RESTART_NEEDED' } else { 'DONE' })
} catch {
  $lines += "ERROR $($_.Exception.Message)"
}
$lines | Set-Content $log
