# Strip the pull-progress noise from verify-compose.log. Result: verify-compose.digest.txt (ASCII only)
$src = Join-Path $PSScriptRoot 'verify-compose.log'
$lines = Get-Content $src -Encoding UTF8
$keep = $lines | Where-Object { $_ -notmatch '^\s*[0-9a-f]{12} (Downloading|Pulling fs layer|Download complete|Extracting|Waiting|Verifying|Pull complete)' }
"total lines=$($lines.Count) kept=$($keep.Count)" | Set-Content (Join-Path $PSScriptRoot 'verify-compose.digest.txt')
$keep | Select-Object -Last 70 | Add-Content (Join-Path $PSScriptRoot 'verify-compose.digest.txt')
