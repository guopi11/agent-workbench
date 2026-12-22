# Step 2 (administrator, after the reboot): install the WSL2 kernel package and make WSL2 the default.
# Result: 2-after-reboot-admin.log  (ASCII only: Windows PowerShell 5.1 reads BOM-less files as ANSI.)
$log = Join-Path $PSScriptRoot '2-after-reboot-admin.log'
$lines = @("start $(Get-Date -Format s)")
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) { 'NOT_ADMIN' | Set-Content $log; exit 1 }
$pending = Test-Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Component Based Servicing\RebootPending'
if ($pending) { $lines += 'REBOOT_STILL_PENDING: restart Windows first'; $lines | Set-Content $log; exit 1 }

$msi = Join-Path $PSScriptRoot 'wsl_update_x64.msi'
$sig = Get-AuthenticodeSignature $msi
if ($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Subject -notmatch 'Microsoft') { $lines += "BAD_SIGNATURE $($sig.Status)"; $lines | Set-Content $log; exit 1 }
$p = Start-Process msiexec.exe -ArgumentList '/i', "`"$msi`"", '/quiet', '/norestart', '/l*v', "`"$PSScriptRoot\wsl_update.msi.log`"" -Wait -PassThru
$lines += "kernel msi exit=$($p.ExitCode)"   # 0 = ok, 3010 = ok but reboot suggested, 1638 = already installed

$out = (& wsl.exe --set-default-version 2 2>&1 | Out-String) -replace "`0", ''
$lines += "set-default-version 2: exit=$LASTEXITCODE $($out.Trim())"
$lines += "LxssManager: $((Get-Service LxssManager -ErrorAction SilentlyContinue).Status)"
$lines += "HypervisorPresent: $((Get-CimInstance Win32_ComputerSystem).HypervisorPresent)"
$lines += 'DONE'
$lines | Set-Content $log
