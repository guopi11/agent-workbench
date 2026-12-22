# Run ONCE as administrator: allow inbound TCP 11434 (local model server) ONLY from the WSL virtual adapter,
# so containers can reach it but the LAN cannot. Result: allow-wsl-llm-firewall.log (ASCII only)
$log = Join-Path $PSScriptRoot 'allow-wsl-llm-firewall.log'
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) { 'NOT_ADMIN' | Set-Content $log; exit 1 }
try {
  $name = 'agent-llm-11434-from-WSL'
  Get-NetFirewallRule -DisplayName $name -ErrorAction SilentlyContinue | Remove-NetFirewallRule
  New-NetFirewallRule -DisplayName $name -Direction Inbound -Action Allow -Protocol TCP -LocalPort 11434 `
    -InterfaceAlias 'vEthernet (WSL)' -RemoteAddress '172.16.0.0/12' -Profile Any | Out-Null
  $r = Get-NetFirewallRule -DisplayName $name
  "RULE_OK name=$($r.DisplayName) enabled=$($r.Enabled) action=$($r.Action)" | Set-Content $log
} catch {
  "ERROR $($_.Exception.Message)" | Set-Content $log
}
