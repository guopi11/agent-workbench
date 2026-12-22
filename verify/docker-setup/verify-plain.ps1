# Simulate a freshly opened PowerShell without -ExecutionPolicy Bypass: PATH refreshed from the registry, then a bare "docker".
# Run via:  powershell -NoProfile -Command "Get-Content <this file> -Raw | Invoke-Expression"   Result: verify-plain.log (ASCII only)
$env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
$logFile = 'C:\project2\agent\verify\docker-setup\verify-plain.log'
$o = @("now=$(Get-Date -Format s)", "policy(Effective)=$(Get-ExecutionPolicy)")
$cmd = Get-Command docker -ErrorAction SilentlyContinue
$o += "Get-Command docker -> $($cmd.Source) ($($cmd.CommandType))"
$o += "docker ps -a: $((docker ps -a --format '{{.Names}} {{.Status}}' 2>&1 | Out-String).Trim())"
$o += "docker images: $((docker images --format '{{.Repository}}:{{.Tag}} {{.Size}}' 2>&1 | Out-String).Trim())"
$o | Set-Content $logFile
