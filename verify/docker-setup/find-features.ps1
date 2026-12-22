# 在原项目里找 AIGC 工作流 和 轻加工/视频编辑 相关代码。结果: find-features.log (UTF-8)
$roots = 'C:\project2\shorttv-adsputin-manager', 'C:\project2\content-center', 'C:\project2\agent\extracted'
$exclude = '\\node_modules\\|\\target\\|\\dist\\|\\\.git\\|\\build\\|\\\.idea\\'
$patterns = @(
  @{ name = 'workflow'; re = '(?i)aigc.?workflow|workflow.?aigc|AigcWorkflow|aigc_workflow|工作流' },
  @{ name = 'light-edit'; re = '(?i)light.?edit|lightEdit|轻加工|light_process|lightProcess|video.?edit|videoEdit|剪辑|裁剪|clip.?edit|timeline' }
)
$o = @()
foreach ($p in $patterns) {
  $o += "########## $($p.name)"
  foreach ($r in $roots) {
    if (-not (Test-Path $r)) { $o += "missing root $r"; continue }
    $files = Get-ChildItem $r -Recurse -File -Include *.java, *.vue, *.ts, *.js, *.xml, *.sql, *.yml, *.yaml, *.md -ErrorAction SilentlyContinue | Where-Object { $_.FullName -notmatch $exclude }
    $hits = $files | Select-String -Pattern $p.re -List -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Path
    $o += "=== $r : $(@($hits).Count) files"
    # group by directory to keep the output short
    $o += ($hits | ForEach-Object { Split-Path $_ -Parent } | Group-Object | Sort-Object Count -Descending | Select-Object -First 40 | ForEach-Object { "  $($_.Count)  $($_.Name.Replace($r, ''))" })
  }
}
$o | Set-Content (Join-Path $PSScriptRoot 'find-features.log') -Encoding UTF8
