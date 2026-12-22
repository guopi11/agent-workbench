# Check the firewall rule as seen by a normal (non-admin) user. Result: fw-check.log (ASCII only)
$o = @("now=$(Get-Date -Format s)")
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
$o += "admin=$isAdmin"
$o += "by DisplayName:"
$o += (Get-NetFirewallRule -DisplayName 'agent-llm-11434-from-WSL' -ErrorAction SilentlyContinue | Select-Object DisplayName, Enabled, Direction, Action, Profile | Format-List | Out-String)
$o += "by wildcard:"
$o += (Get-NetFirewallRule -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like 'agent-llm*' } | Select-Object DisplayName, Enabled | Format-List | Out-String)
$o += "netsh:"
$o += ((netsh advfirewall firewall show rule name='agent-llm-11434-from-WSL' 2>&1 | Out-String))
$o | Set-Content (Join-Path $PSScriptRoot 'fw-check.log')
