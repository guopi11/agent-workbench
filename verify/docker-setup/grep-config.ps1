# How are DATABASE_URL / REDIS_URL / OLLAMA_* read? Result: grep-config.log (UTF-8)
$o = @()
$o += '=== nuxt.config.ts runtimeConfig'
$cfg = Get-Content 'C:\project2\agent\web\nuxt.config.ts' -Encoding UTF8
$start = ($cfg | Select-String 'runtimeConfig').LineNumber | Select-Object -First 1
if ($start) { $o += ($cfg | Select-Object -Skip ($start - 1) -First 30 | ForEach-Object { $_ }) }
$o += '=== usages of process.env / databaseUrl / redisUrl under server/'
$o += (Select-String -Path 'C:\project2\agent\web\server\*\*.ts', 'C:\project2\agent\web\server\*\*\*.ts', 'C:\project2\agent\web\prisma.config.ts' -Pattern 'process\.env|databaseUrl|redisUrl|DATABASE_URL|REDIS_URL' -Encoding UTF8 | ForEach-Object { "$($_.Path.Replace('C:\project2\agent\web\', '')):$($_.LineNumber): $($_.Line.Trim())" })
$o | Set-Content 'C:\project2\agent\verify\docker-setup\grep-config.log' -Encoding UTF8
