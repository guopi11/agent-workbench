# Step 3 (normal user, after step 2): import Ubuntu Base as WSL distro "docker", install Docker Engine inside it,
# and add a Windows "docker" command (C:\wsl\bin\docker.cmd) plus a hidden keepalive started at login.
# Result: 3-install-docker.log  (ASCII only: Windows PowerShell 5.1 reads BOM-less files as ANSI.)
# Continue (not Stop): in Windows PowerShell 5.1, any stderr line from a native command (apt warnings)
# would otherwise become a terminating error. Failures are detected explicitly below.
$ErrorActionPreference = 'Continue'
$here = $PSScriptRoot
$log = Join-Path $here '3-install-docker.log'
$distro = 'docker'
$root = 'C:\wsl'
$tar = Join-Path $here 'ubuntu-base-24.04.5-base-amd64.tar.gz'
function Log($s) { Add-Content $log $s }
function WslText($a) { ((& wsl.exe @a 2>&1 | Out-String) -replace "`0", '').Trim() }
Set-Content $log "start $(Get-Date -Format s)"

try {
  # 1. import
  $list = WslText @('-l', '-q')
  if ($list -split "`r?`n" | Where-Object { $_.Trim() -eq $distro }) {
    Log "distro $distro already exists"
  } else {
    if (-not (Test-Path $tar)) { throw "missing $tar (run fetch-ubuntu.mjs first)" }
    New-Item -ItemType Directory -Force "$root\$distro" | Out-Null
    $o = WslText @('--import', $distro, "$root\$distro", $tar, '--version', '2')
    Log "import exit=$LASTEXITCODE $o"
    if ($LASTEXITCODE -ne 0) { throw 'wsl --import failed' }
  }
  Log (WslText @('-l', '-v'))

  # 2. install Docker inside (strip CR in case the script got CRLF line endings)
  $sh = '/mnt/c' + ($here.Substring(2) -replace '\\', '/') + '/setup-docker.sh'
  # bash writes everything (stdout+stderr) to setup-docker.log itself, so PowerShell never sees stderr
  $shlog = '/mnt/c' + ($here.Substring(2) -replace '\\', '/') + '/setup-docker.log'
  & wsl.exe -d $distro -u root -e bash -c "tr -d '\r' < '$sh' | bash > '$shlog' 2>&1"
  Log "setup-docker.sh exit=$LASTEXITCODE"
  $shText = Get-Content (Join-Path $here 'setup-docker.log') -Raw -ErrorAction SilentlyContinue
  if ($shText -notmatch 'SETUP_DOCKER_OK') { throw 'setup-docker.sh did not finish, see setup-docker.log' }

  # 3. helper scripts inside the distro
  $helpers = @'
cat > /usr/local/bin/winrun <<'EOF'
#!/bin/bash
# called by docker.cmd: winrun <windows cwd> <docker args...>
dir=$(wslpath -a "$1" 2>/dev/null || echo /root); shift
/usr/local/bin/start-dockerd || exit 1
cd "$dir" 2>/dev/null || cd /root
exec docker "$@"
EOF
cat > /usr/local/bin/docker-keepalive <<'EOF'
#!/bin/bash
# keeps the distro (and dockerd) running; only one instance thanks to flock
exec flock -n /run/docker-keepalive.lock bash -c '/usr/local/bin/start-dockerd >/dev/null 2>&1; exec sleep infinity'
EOF
chmod +x /usr/local/bin/winrun /usr/local/bin/docker-keepalive
'@
  & wsl.exe -d $distro -u root -e bash -c ($helpers -replace "`r", '') | Out-Null

  # 4. Windows side: docker.cmd, hidden keepalive, autostart at login, user PATH
  New-Item -ItemType Directory -Force "$root\bin" | Out-Null
  $vbs = "$root\bin\docker-keepalive.vbs"
  Set-Content $vbs 'CreateObject("WScript.Shell").Run "wsl.exe -d docker -u root -e /usr/local/bin/docker-keepalive", 0, False' -Encoding ASCII
  Set-Content "$root\bin\docker.cmd" @(
    '@echo off',
    'wscript.exe //nologo "%~dp0docker-keepalive.vbs"',
    'wsl.exe -d docker -u root -e /usr/local/bin/winrun "%CD%." %*'
  ) -Encoding ASCII
  $startup = [Environment]::GetFolderPath('Startup')
  Copy-Item $vbs (Join-Path $startup 'docker-keepalive.vbs') -Force
  $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
  if (($userPath -split ';') -notcontains "$root\bin") {
    [Environment]::SetEnvironmentVariable('Path', ($userPath.TrimEnd(';') + ";$root\bin"), 'User')
    Log "added $root\bin to user PATH"
  }
  & wscript.exe //nologo $vbs
  Start-Sleep -Seconds 3
  Log (& "$root\bin\docker.cmd" version 2>&1 | Out-String)
  Log 'INSTALL_OK'
} catch {
  Log "ERROR $($_.Exception.Message)"
  exit 1
}
