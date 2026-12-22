# 状态探测：任务状态、发行版、docker 是否可用。结果写到 probe.log
$o = @("now=$(Get-Date -Format s)")
$o += "task=$((Get-ScheduledTask -TaskName AgentDockerSetup -ErrorAction SilentlyContinue).State)"
$o += "docker.cmd=$(Test-Path C:\wsl\bin\docker.cmd)"
$o += "distros:"
$o += ((& wsl.exe -l -v 2>&1 | Out-String) -replace "`0", '')
$o += "dockerd in distro:"
$o += ((& wsl.exe -d docker -u root -e bash -c 'pgrep -a dockerd; docker --version; ls /var/log/apt/history.log 2>&1; tail -3 /var/log/apt/term.log 2>&1' 2>&1 | Out-String) -replace "`0", '')
$o | Set-Content (Join-Path $PSScriptRoot 'probe.log')
