# Chinese argument check without relying on the script file encoding. Result: verify-cjk.log (ASCII only)
$cjk = [string]([char]0x6D4B) + [char]0x8BD5 + ' ' + [char]0x4E00 + [char]0x4E0B   # 4 CJK chars with a space
$ErrorActionPreference = 'Continue'
$o = @("now=$(Get-Date -Format s)")
# run a container that prints the env var as hex so the check is independent of console code pages
$out = (& 'C:\wsl\bin\docker.cmd' run --rm -e "NAME=$cjk" busybox sh -c 'printf %s "$NAME" | od -An -tx1' 2>&1 | Out-String).Trim()
$o += "exit=$LASTEXITCODE"
$o += "hex: $out"
$o += 'expected: e6 b5 8b e8 af 95 20 e4 b8 80 e4 b8 8b'
$o | Set-Content (Join-Path $PSScriptRoot 'verify-cjk.log')
