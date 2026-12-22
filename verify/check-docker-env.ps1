# 检查安装 Docker Desktop 的前置条件，结果写到 docker-env.txt
$o = @()
$os = Get-CimInstance Win32_OperatingSystem
$o += "OS: $($os.Caption) build $($os.BuildNumber) $($os.OSArchitecture)"
$cpu = Get-CimInstance Win32_Processor | Select-Object -First 1
$o += "CPU: $($cpu.Name) virtFirmware=$($cpu.VirtualizationFirmwareEnabled) SLAT=$($cpu.SecondLevelAddressTranslationExtensions)"
$o += "HypervisorPresent: $((Get-CimInstance Win32_ComputerSystem).HypervisorPresent)"
$o += "Admin: $(([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator))"
$o += "winget: $(try { winget --version } catch { 'none' })"
$o += "docker cli: $(try { docker --version } catch { 'none' })"
$o += "DockerDesktop dir: $(Test-Path 'C:\Program Files\Docker\Docker')"
$o += "C free GB: $([math]::Round((Get-PSDrive C).Free/1GB,1))"
$o += "--- wsl --version"
$o += ((wsl --version 2>&1 | Out-String) -replace "`0", '')
$o += "--- wsl --status"
$o += ((wsl --status 2>&1 | Out-String) -replace "`0", '')
$o += "--- wsl -l -v"
$o += ((wsl -l -v 2>&1 | Out-String) -replace "`0", '')
$o += "--- features"
foreach ($f in 'Microsoft-Windows-Subsystem-Linux', 'VirtualMachinePlatform', 'Microsoft-Hyper-V-All') {
  try { $o += "$f : $((Get-WindowsOptionalFeature -Online -FeatureName $f -ErrorAction Stop).State)" } catch { $o += "$f : 查询失败（需要管理员）$($_.Exception.Message)" }
}
$o += "--- services"
foreach ($s in 'vmcompute', 'LxssManager', 'WslService', 'com.docker.service') {
  $svc = Get-Service $s -ErrorAction SilentlyContinue
  $o += "$s : $(if ($svc) { $svc.Status } else { 'none' })"
}
$o | Set-Content (Join-Path $PSScriptRoot 'docker-env.txt') -Encoding utf8
