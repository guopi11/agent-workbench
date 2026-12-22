# Show ignore files and lockfile registry hosts. Result: peek-ignore.log (ASCII only)
$o = @()
foreach ($f in 'C:\project2\agent\web\.dockerignore', 'C:\project2\agent\.gitignore', 'C:\project2\agent\web\.gitignore') {
  $o += "=== $f exists=$(Test-Path $f)"
  if (Test-Path $f) { $o += (Get-Content $f -Encoding UTF8) }
}
$lock = 'C:\project2\agent\web\package-lock.json'
$o += "=== lockfile exists=$(Test-Path $lock)"
if (Test-Path $lock) {
  $hosts = Select-String -Path $lock -Pattern '"resolved": "https?://([^/]+)/' | ForEach-Object { $_.Matches[0].Groups[1].Value } | Group-Object | Sort-Object Count -Descending | Select-Object -First 5
  $o += ($hosts | ForEach-Object { "$($_.Name) x$($_.Count)" })
}
$o += "=== npmrc"
foreach ($f in 'C:\project2\agent\web\.npmrc', "$env:USERPROFILE\.npmrc") { $o += "$f exists=$(Test-Path $f)"; if (Test-Path $f) { $o += (Get-Content $f | Where-Object { $_ -notmatch 'authToken|_auth' }) } }
$o | Set-Content (Join-Path $PSScriptRoot 'peek-ignore.log') -Encoding UTF8
