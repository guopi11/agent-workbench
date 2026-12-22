# Lightweight Windows-side check (does NOT call wsl/docker). Writes immediately. Result: lite.log (ASCII only)
$p = Join-Path $PSScriptRoot 'lite.log'
"now=$(Get-Date -Format s)" | Set-Content $p
function L($s) { Add-Content $p $s }
L "--- processes"
Get-Process -Name wsl, wslhost, wslservice, vmmem, vmmemWSL, powershell, node, wscript -ErrorAction SilentlyContinue |
  Select-Object Name, Id, StartTime, @{n = 'CPUs'; e = { [math]::Round($_.CPU, 1) } }, @{n = 'MemMB'; e = { [math]::Round($_.WorkingSet64 / 1MB) } } | Format-Table -AutoSize | Out-String | Add-Content $p
L "--- command lines of powershell/wsl children"
Get-CimInstance Win32_Process -Filter "Name='powershell.exe' or Name='wsl.exe'" | ForEach-Object { "$($_.ProcessId) parent=$($_.ParentProcessId) $($_.CommandLine.Substring(0, [math]::Min(170, $_.CommandLine.Length)))" } | Add-Content $p
L "--- distro disk"
Get-ChildItem C:\wsl\docker -ErrorAction SilentlyContinue | ForEach-Object { "$($_.Name) $([math]::Round($_.Length / 1MB)) MB modified $($_.LastWriteTime)" } | Add-Content $p
L "--- log mtimes"
foreach ($f in 'up-windows-gpu.log', 'peek.log', 'fw-check.log') { $x = Join-Path $PSScriptRoot $f; L "$f exists=$(Test-Path $x) mtime=$(if (Test-Path $x) { (Get-Item $x).LastWriteTime })" }
L "--- listening"
Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $_.LocalPort -in 11434, 3000, 5432, 6379 } | Select-Object LocalAddress, LocalPort | Format-Table -AutoSize | Out-String | Add-Content $p
L 'LITE_DONE'
