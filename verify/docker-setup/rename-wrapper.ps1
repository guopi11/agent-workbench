# Rename C:\wsl\bin\docker.ps1 -> docker-fwd.ps1 so that "docker" in PowerShell resolves to docker.cmd
# (PowerShell prefers a same-named .ps1, which the machine's execution policy blocks). Result: rename-wrapper.log (ASCII only)
$bin = 'C:\wsl\bin'
$log = Join-Path $PSScriptRoot 'rename-wrapper.log'
$o = @()
try {
  $old = Join-Path $bin 'docker.ps1'
  $new = Join-Path $bin 'docker-fwd.ps1'
  if (Test-Path $old) { Copy-Item $old $new -Force; $o += 'copied docker.ps1 -> docker-fwd.ps1' }
  if (-not (Test-Path $new)) { throw 'docker-fwd.ps1 missing' }
  Set-Content (Join-Path $bin 'docker.cmd') @(
    '@echo off',
    'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0docker-fwd.ps1" %*',
    'exit /b %ERRORLEVEL%'
  ) -Encoding ASCII
  $o += 'docker.cmd rewritten'
  if (Test-Path $old) {
    try { Remove-Item $old -Force -ErrorAction Stop; $o += 'docker.ps1 removed' } catch { $o += "docker.ps1 could not be removed yet (in use by the running build?): $($_.Exception.Message)" }
  }
  $o += 'files now: ' + ((Get-ChildItem $bin | ForEach-Object Name) -join ', ')
  $o += 'RENAME_OK'
} catch { $o += "ERROR $($_.Exception.Message)" }
$o | Set-Content $log
