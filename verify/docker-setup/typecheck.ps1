# nuxt typecheck for the web project. Result: typecheck.log (UTF-8)
$ErrorActionPreference = 'Continue'
Set-Location 'C:\project2\agent\web'
$out = (& npx.cmd nuxt typecheck 2>&1 | Out-String)
"exit=$LASTEXITCODE`n$out" | Set-Content (Join-Path $PSScriptRoot 'typecheck.log') -Encoding UTF8
