# Run the regression against the Dockerised web (http://localhost:3000) with the DB in the postgres container (127.0.0.1:5432).
# Steps: health -> reset+seed -> clear rate limits -> smoke (no model calls) -> real-eval (real model)
# Result: run-tests.log (UTF-8). Usage: run-tests.ps1 [-SkipReal]
param([switch]$SkipReal)
$ErrorActionPreference = 'Continue'
$web = 'C:\project2\agent\web'
$log = Join-Path $PSScriptRoot 'run-tests.log'
$docker = 'C:\wsl\bin\docker.cmd'
"start $(Get-Date -Format s)" | Set-Content $log -Encoding UTF8
function L($s) { Add-Content $log $s -Encoding UTF8 }
function Step($name, [scriptblock]$b) {
  L "`n== $name  ($(Get-Date -Format T))"
  $out = (& $b 2>&1 | Out-String)
  L $out.TrimEnd()
}
$env:BASE_URL = 'http://localhost:3000'
$env:DATABASE_URL = 'postgresql://agent:agent@127.0.0.1:5432/agent'
$env:REDIS_URL = 'redis://127.0.0.1:6379/0'
Set-Location $web

Step 'health' { (Invoke-WebRequest -UseBasicParsing http://localhost:3000/api/health -TimeoutSec 15).Content }
# reset seed data from the host (same seed script as the local run; the DB is the container's)
Step 'seed (reset)' { & npx.cmd tsx prisma/seed.ts }
Step 'clear rate limits' { & node ..\verify\clear-rate.mjs }
Step 'smoke test (SKIP_LLM=1: no model calls)' { $env:SKIP_LLM = '1'; & npx.cmd tsx scripts/smoke-test.ts; Remove-Item Env:\SKIP_LLM }
# e2e-extra.ts is NOT run here: its assertions follow the scripted fake model (final.mjs runs it with FAKE_LLM);
# against the real model the real-eval below is the meaningful check.
if (-not $SkipReal) {
  Step 'seed (reset) for real-eval' { & npx.cmd tsx prisma/seed.ts }
  Step 'clear rate limits' { & node ..\verify\clear-rate.mjs }
  Step 'real-eval (real model on the Windows GPU)' { & npx.cmd tsx scripts/real-eval.ts }
}
L "`nRUN_TESTS_DONE $(Get-Date -Format s)"
