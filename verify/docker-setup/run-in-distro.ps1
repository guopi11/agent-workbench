# Run a shell script from this folder inside the distro as root; output goes to <name>.out (ASCII only)
# Usage: run-in-distro.ps1 -Script net-test.sh
param([Parameter(Mandatory)][string]$Script)
$src = '/mnt/c' + ((Join-Path $PSScriptRoot $Script).Substring(2) -replace '\\', '/')
$out = Join-Path $PSScriptRoot ($Script + '.out')
& wsl.exe -d docker -u root -e bash -c "tr -d '\r' < '$src' | bash > '$($src).out' 2>&1"
"exit=$LASTEXITCODE" | Add-Content (Join-Path $PSScriptRoot 'run-in-distro.log')
