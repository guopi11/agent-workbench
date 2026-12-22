# What is the web image build doing right now? Result: build-peek.log (ASCII only)
$log = Join-Path $PSScriptRoot 'build-peek.log'
"now=$(Get-Date -Format s)" | Set-Content $log
function L($s) { Add-Content $log $s }
# processes inside the distro (build steps run in containers; npm/apt would show up in the host process list of the distro)
L '--- distro processes (build related)'
$ps = (& wsl.exe -d docker -u root -e bash -c 'ps -eo pid,etimes,pcpu,cmd --sort=-pcpu | head -25 | cut -c1-170' 2>&1 | Out-String) -replace "`0", ''
L $ps
L '--- buildkit active containers / cache'
$x = (& wsl.exe -d docker -u root -e bash -c 'docker ps --format "{{.ID}} {{.Image}} {{.Status}}"; docker system df 2>&1 | head -8; ls -la /var/lib/docker/overlayfs 2>/dev/null | head -3' 2>&1 | Out-String) -replace "`0", ''
L $x
L '--- network speed test from the distro to the registries (3s each)'
$n = (& wsl.exe -d docker -u root -e bash -c 'for u in https://registry.npmmirror.com/vue https://docker.m.daocloud.io/v2/ https://mirrors.tuna.tsinghua.edu.cn/debian/dists/bookworm/InRelease; do printf "%s -> " "$u"; curl -s -o /dev/null -m 6 -w "%{http_code} %{time_total}s\n" "$u"; done' 2>&1 | Out-String) -replace "`0", ''
L $n
L 'BUILD_PEEK_DONE'
