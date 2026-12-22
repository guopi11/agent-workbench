# Rewrite the Windows-side docker wrapper so arguments with spaces / quotes / braces reach docker unchanged.
# docker.cmd -> docker-fwd.ps1 (encodes each argument as base64) -> wsl.exe -> /usr/local/bin/winrun (decodes) -> docker
# Result: fix-docker-cmd.log (ASCII only)
$root = 'C:\wsl'
$log = Join-Path $PSScriptRoot 'fix-docker-cmd.log'
$o = @()
try {
  # 1. Ubuntu side: winrun now takes base64 arguments
  $winrun = @'
#!/bin/bash
# usage: winrun <b64 windows cwd> [<b64 arg>...]  -- every argument is base64 so nothing gets re-parsed
dec() { printf '%s' "$1" | base64 -d; }
dir=$(wslpath -a "$(dec "$1")" 2>/dev/null || echo /root); shift
args=()
for a in "$@"; do args+=("$(dec "$a")"); done
/usr/local/bin/start-dockerd || exit 1
cd "$dir" 2>/dev/null || cd /root
exec docker "${args[@]}"
'@
  $b64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(($winrun -replace "`r", '')))
  & wsl.exe -d docker -u root -e bash -c "echo $b64 | base64 -d > /usr/local/bin/winrun && chmod +x /usr/local/bin/winrun"
  $o += "winrun written exit=$LASTEXITCODE"

  # 2. Windows side
  $ps1 = @'
# docker wrapper: forwards the arguments to Docker Engine inside the WSL distro "docker"
$vbs = Join-Path $PSScriptRoot 'docker-keepalive.vbs'
Start-Process wscript.exe -ArgumentList '//nologo', "`"$vbs`"" -WindowStyle Hidden
function B64($s) { [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([string]$s)) }
$wslArgs = @('-d', 'docker', '-u', 'root', '-e', '/usr/local/bin/winrun', (B64 (Get-Location).Path))
foreach ($a in $args) { $wslArgs += (B64 $a) }
[Console]::OutputEncoding = [Text.Encoding]::UTF8
& wsl.exe @wslArgs
exit $LASTEXITCODE
'@
  # Not named docker.ps1: PowerShell would resolve "docker" to the .ps1 first and the execution policy blocks it
  Set-Content "$root\bin\docker-fwd.ps1" $ps1 -Encoding ASCII
  Set-Content "$root\bin\docker.cmd" @(
    '@echo off',
    'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0docker-fwd.ps1" %*',
    'exit /b %ERRORLEVEL%'
  ) -Encoding ASCII
  $o += 'wrapper written'
  $o += 'FIX_OK'
} catch {
  $o += "ERROR $($_.Exception.Message)"
}
$o | Set-Content $log
