# Is the up-windows-gpu job still running, and what does the log say now? Result: lite2.log (ASCII only)
$p = Join-Path $PSScriptRoot 'lite2.log'
"now=$(Get-Date -Format s)" | Set-Content $p
$job = Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -match 'up-windows-gpu|docker\.ps1' }
Add-Content $p "up/docker.ps1 processes: $(@($job).Count)"
$job | ForEach-Object { Add-Content $p "  pid=$($_.ProcessId) started=$($_.CreationDate) $($_.CommandLine.Substring(0, [math]::Min(120, $_.CommandLine.Length)))" }
$lg = Join-Path $PSScriptRoot 'up-windows-gpu.log'
Add-Content $p "up log mtime=$((Get-Item $lg).LastWriteTime) size=$((Get-Item $lg).Length)"
Add-Content $p "--- up log tail"
Get-Content $lg -Tail 40 | Add-Content $p
Add-Content $p "--- vhdx"
Get-ChildItem C:\wsl\docker | ForEach-Object { Add-Content $p "$($_.Name) $([math]::Round($_.Length / 1MB)) MB $($_.LastWriteTime)" }
Add-Content $p 'LITE2_DONE'
