# Find how containers can reach the Windows host. Result: net-probe.log (ASCII only)
$o = @("now=$(Get-Date -Format s)")
$o += "--- WSL default gateway / resolv.conf nameserver (Windows host as seen from the distro)"
$o += ((& wsl.exe -d docker -u root -e bash -c "ip route show default; grep nameserver /etc/resolv.conf; ip -4 addr show eth0 | grep inet" 2>&1 | Out-String) -replace "`0", '')
$o += "--- Windows adapters"
$o += (Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.InterfaceAlias -match 'WSL|vEthernet' } | Select-Object InterfaceAlias, IPAddress, PrefixLength | Format-Table -AutoSize | Out-String)
$o += "--- Windows network profile of WSL adapter"
$o += (Get-NetConnectionProfile | Select-Object Name, InterfaceAlias, NetworkCategory | Format-Table -AutoSize | Out-String)
$o += "--- firewall rules mentioning 11434"
$o += (Get-NetFirewallRule -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -match '11434|llama' } | Select-Object DisplayName, Enabled, Direction, Action | Format-Table -AutoSize | Out-String)
$o += "--- who listens on 11434 / 3000 / 5432 / 6379 on Windows"
$o += (Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $_.LocalPort -in 11434, 3000, 5432, 6379 } | Select-Object LocalAddress, LocalPort, OwningProcess | Format-Table -AutoSize | Out-String)
$o | Set-Content (Join-Path $PSScriptRoot 'net-probe.log')
