# Start the project in Docker with the model on the Windows host (GPU):
#   postgres + redis + web in containers, Qwen via verify/llama-ollama.mjs on Windows.
# Usage: up-windows-gpu.ps1 [-NoBuild] [-Down]   Result: up-windows-gpu.log (ASCII only)
param([switch]$NoBuild, [switch]$Down)
$ErrorActionPreference = 'Continue'
$root = 'C:\project2\agent'
$verify = Join-Path $root 'verify'
$log = Join-Path $PSScriptRoot 'up-windows-gpu.log'
$docker = 'C:\wsl\bin\docker.cmd'
$envFile = Join-Path $root '.env.windows-gpu'
Set-Content $log "start $(Get-Date -Format s)"
function Log($s) { Add-Content $log $s }
function Fail($s) { Log "FAIL $s"; exit 1 }

Set-Location $root
$files = @('-f', 'docker-compose.yml', '-f', 'docker-compose.windows-gpu.yml')

if ($Down) {
  $out = (& $docker compose --env-file .env.windows-gpu @files down 2>&1 | Out-String)
  Log $out; Log 'DOWN_OK'; exit 0
}

# 1. Windows host address as seen from WSL / containers (it can change after a reboot, so detect every time)
$hostIp = (Get-NetIPAddress -AddressFamily IPv4 -InterfaceAlias 'vEthernet (WSL)' -ErrorAction SilentlyContinue | Select-Object -First 1).IPAddress
if (-not $hostIp) { Fail 'adapter "vEthernet (WSL)" not found: start WSL first (run: wsl -d docker -e true)' }
Log "windows host ip for containers: $hostIp"

# 2. env file for compose (not committed; .gitignore has .env*)
@(
  "WINDOWS_HOST_IP=$hostIp",
  '# Mirrors for this network (remove the two lines on a normal network)',
  'NPM_REGISTRY=https://registry.npmmirror.com',
  'APT_MIRROR=mirrors.tuna.tsinghua.edu.cn'
) | Set-Content $envFile -Encoding ASCII

# 3. model server must listen on that address too (127.0.0.1 is always on)
$listening = Get-NetTCPConnection -State Listen -LocalPort 11434 -ErrorAction SilentlyContinue | Select-Object -ExpandProperty LocalAddress
Log "11434 listening on: $($listening -join ', ')"
if ($listening -notcontains $hostIp) {
  Log 'restarting model server with LLAMA_HOST (loads the model, ~10 s)'
  $env:LLAMA_HOST = $hostIp
  Push-Location $verify
  $o = (& node swap-llm.mjs 2>&1 | Out-String)
  Pop-Location
  Log $o.Trim()
  $listening = Get-NetTCPConnection -State Listen -LocalPort 11434 -ErrorAction SilentlyContinue | Select-Object -ExpandProperty LocalAddress
  Log "11434 listening on: $($listening -join ', ')"
  if ($listening -notcontains $hostIp) { Fail "model server is not listening on $hostIp (see verify\llama-ollama.log)" }
}

# 4. firewall rule (admin, once)
# Get-NetFirewallRule returns nothing for a non-admin user, so ask netsh (works without admin; matches by the 11434 port line)
$fw = (netsh advfirewall firewall show rule name='agent-llm-11434-from-WSL' 2>&1 | Out-String)
if ($fw -notmatch '11434') { Log 'WARNING firewall rule missing: containers will probably time out. Run allow-wsl-llm-firewall.ps1 as administrator.' } else { Log 'firewall rule present' }

# 5. docker engine up?
$v = (& $docker version --format '{{.Server.Version}}' 2>&1 | Out-String).Trim()
Log "docker server: $v"
if ($v -notmatch '^\d') { Fail 'docker engine is not reachable' }

# 6. build + start
$buildArgs = @(); if (-not $NoBuild) { $buildArgs = @('--build') }
$out = (& $docker compose --env-file .env.windows-gpu @files up -d --wait --wait-timeout 300 @buildArgs 2>&1 | Out-String)
Log ($out -split "`n" | Where-Object { $_ -notmatch '^\s*[0-9a-f]{12} (Downloading|Pulling fs layer|Download complete|Extracting|Waiting|Verifying|Pull complete)' } | Select-Object -Last 60 | Out-String)
Log ((& $docker compose --env-file .env.windows-gpu @files ps 2>&1 | Out-String))

# 7. checks from inside the web container
# no quotes around the URL: PowerShell 5.1 passes embedded quotes to a .cmd wrapper unreliably (see README, known limits)
$modelUrl = "http://${hostIp}:11434/api/tags"
$tags = (& $docker compose --env-file .env.windows-gpu @files exec -T web curl -s -m 8 $modelUrl 2>&1 | Out-String).Trim()
Log "container -> model server: $tags"
$health = (& $docker compose --env-file .env.windows-gpu @files exec -T web curl -s -m 8 http://localhost:3000/api/health 2>&1 | Out-String).Trim()
Log "web health: $health"
Log 'UP_DONE'
