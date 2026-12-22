# Quick WSL / virtualization status. Result: status.log (ASCII only)
$o = @("time $(Get-Date -Format s)")
$o += "HypervisorPresent: $((Get-CimInstance Win32_ComputerSystem).HypervisorPresent)"
$boot = (Get-CimInstance Win32_OperatingSystem).LastBootUpTime
$o += "LastBoot: $boot"
foreach ($s in 'LxssManager', 'vmcompute', 'hns', 'WslService') {
  $svc = Get-Service $s -ErrorAction SilentlyContinue
  $o += "service $s : $(if ($svc) { $svc.Status } else { 'none' })"
}
$pending = Test-Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Component Based Servicing\RebootPending'
$o += "CBS RebootPending: $pending"
$o += "wsl.exe: $((Get-Command wsl.exe -ErrorAction SilentlyContinue).Source)"
$o += "--- wsl --status"
$o += ((& wsl.exe --status 2>&1 | Out-String) -replace "`0", '')
$o += "--- wsl -l -v"
$o += ((& wsl.exe -l -v 2>&1 | Out-String) -replace "`0", '')
$o | Set-Content (Join-Path $PSScriptRoot 'status.log')
