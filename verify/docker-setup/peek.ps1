# Peek at Docker state while a long job runs. Result: peek.log (ASCII only)
$d = 'C:\wsl\bin\docker.cmd'
$o = @("now=$(Get-Date -Format s)")
$o += "--- images"
$o += (& $d images 2>&1 | Out-String)
$o += "--- containers"
$o += (& $d ps -a 2>&1 | Out-String)
$o += "--- buildkit / compose processes in the distro"
$o += ((& wsl.exe -d docker -u root -e bash -c 'ps -eo pid,etimes,cmd | grep -E "docker (compose|buildx)|buildkitd|npm|apt-get" | grep -v grep | cut -c1-150' 2>&1 | Out-String) -replace "`0", '')
$o += "--- listening 11434"
$o += (Get-NetTCPConnection -State Listen -LocalPort 11434 -ErrorAction SilentlyContinue | Select-Object LocalAddress, LocalPort | Format-Table -AutoSize | Out-String)
$o | Set-Content (Join-Path $PSScriptRoot 'peek.log')
