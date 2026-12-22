# Run web/scripts/copy-repro.ts (3 sessions of "write 2 pre-roll copies") against the Dockerised web. Result: copy-repro-docker.log (UTF-8)
$ErrorActionPreference = 'Continue'
$env:BASE_URL = 'http://localhost:3000'
$env:DATABASE_URL = 'postgresql://agent:agent@127.0.0.1:5432/agent'
$env:REDIS_URL = 'redis://127.0.0.1:6379/0'
Set-Location 'C:\project2\agent\web'
& npx.cmd tsx prisma/seed.ts *> $null
& node ..\verify\clear-rate.mjs *> $null
(& npx.cmd tsx scripts/copy-repro.ts 2>&1 | Out-String) | Set-Content (Join-Path $PSScriptRoot 'copy-repro-docker.log') -Encoding UTF8
