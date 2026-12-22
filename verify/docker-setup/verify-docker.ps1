# Verify the Windows-side docker command. Result: verify-docker.log (ASCII only)
$ErrorActionPreference = 'Continue'
$d = 'C:\wsl\bin\docker.cmd'
$o = @("now=$(Get-Date -Format s)")
function Run($label, $args1) {
  $out = (cmd.exe /c "`"$d`" $($args1 -join ' ') 2>&1" | Out-String).Trim()
  $script:o += "--- $label (exit=$LASTEXITCODE)"
  $script:o += $out
}
Run 'version format (spaces + braces)' @('version', '--format', '"client={{.Client.Version}} server={{.Server.Version}}"')
Run 'label with space' @('run', '--rm', '--label', '"a=b c"', 'hello-world')
Run 'env with chinese' @('run', '--rm', '-e', '"NAME=测试 一下"', 'hello-world')
Run 'compose version' @('compose', 'version')
Run 'info (mirrors, storage, cgroup)' @('info', '--format', '"mirrors={{.RegistryConfig.Mirrors}} driver={{.Driver}} cgroup={{.CgroupDriver}} cpus={{.NCPU}} mem={{.MemTotal}}"')
$o | Set-Content (Join-Path $PSScriptRoot 'verify-docker.log') -Encoding UTF8
