# Stop nuxt dev servers. ASCII-only on purpose (PowerShell 5.1 misreads UTF-8 without BOM).
#   -Ids "123,456"  stop only these PIDs, and only if their command line contains "nuxt dev" or "nuxi"
#   -All            stop every node.exe whose command line contains "nuxt dev" or "nuxi ... dev"
# Result is written to verify/stop-nuxt-dev.txt
param([string]$Ids = '', [switch]$All)
$log = @()
$targets = @()
if ($All) {
  $targets = Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'nuxt dev|nuxi.*\sdev\s' } | ForEach-Object { $_.ProcessId }
} else {
  $targets = $Ids -split ',' | Where-Object { $_ } | ForEach-Object { [int]$_ }
}
foreach ($id in $targets) {
  $p = Get-CimInstance Win32_Process -Filter "ProcessId=$id" -ErrorAction SilentlyContinue
  if (-not $p) { $log += "$id : gone"; continue }
  if ($p.CommandLine -match 'nuxt dev|nuxi') {
    Stop-Process -Id $id -Force -ErrorAction SilentlyContinue
    $log += "$id : stopped"
  } else {
    $log += "$id : not a nuxt dev process, left alone"
  }
}
if (-not $log) { $log = @('nothing to stop') }
$log | Out-File -Encoding ascii 'C:\project2\agent\verify\stop-nuxt-dev.txt'
