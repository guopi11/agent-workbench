# Start only postgres + redis from the project compose file, check health and Windows-side ports, then stop them
# (data volumes are kept). Result: verify-compose.log (ASCII only)
$ErrorActionPreference = 'Continue'
$d = 'C:\wsl\bin\docker.cmd'
$o = @("now=$(Get-Date -Format s)")
Set-Location 'C:\project2\agent'

function Step($label, [scriptblock]$b) {
  $out = (& $b 2>&1 | Out-String).Trim()
  $script:o += "--- $label (exit=$LASTEXITCODE)"
  $script:o += $out
}

Step 'compose config (services)' { & $d compose config --services }
Step 'compose up postgres redis' { & $d compose up -d --wait --wait-timeout 180 postgres redis }
Step 'compose ps' { & $d compose ps }

$o += '--- Windows ports'
foreach ($p in 5432, 6379) {
  $c = New-Object Net.Sockets.TcpClient
  try { $c.Connect('127.0.0.1', $p); $o += "127.0.0.1:$p reachable" } catch { $o += "127.0.0.1:$p NOT reachable: $($_.Exception.Message)" } finally { $c.Close() }
}

Step 'psql select' { & $d compose exec -T postgres psql -U agent -d agent -tA -c 'select version()' }
Step 'redis ping' { & $d compose exec -T redis redis-cli ping }
Step 'stop (volumes kept)' { & $d compose stop postgres redis }
$o += 'COMPOSE_CHECK_DONE'
$o | Set-Content (Join-Path $PSScriptRoot 'verify-compose.log')
