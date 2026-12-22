# 第 1 步：从原项目抽离"投放 AI 数据分析助手"和"二创工作台"的前后端代码（只复制，不修改、不删除原项目）
# 用法：powershell -ExecutionPolicy Bypass -File scripts\extract-legacy.ps1
$ErrorActionPreference = 'Stop'
$root   = 'C:\project2\shorttv-adsputin-manager'
$admin  = "$root\shorttv-adsputin-manager-admin"
$web    = "$root\shorttv-adsputin-manager-web\src"
$putin  = "$admin\ruoyi-modules\ruoyi-putin\src\main\java\org\dromara\putin"
$putinRes = "$admin\ruoyi-modules\ruoyi-putin\src\main\resources"
$job    = "$admin\ruoyi-modules\ruoyi-job\src\main\java\org\dromara\job\snailjob\putin\recreate"
$dest   = 'C:\project2\agent\extracted'
$log    = 'C:\project2\agent\extracted\_robocopy.log'

New-Item -ItemType Directory -Force $dest | Out-Null
if (Test-Path $log) { Remove-Item $log }

function Copy-Dir($src, $dst, [string[]]$excludeDirs = @()) {
  if (-not (Test-Path $src)) { Write-Warning "missing: $src"; return }
  New-Item -ItemType Directory -Force $dst | Out-Null
  Copy-Item (Join-Path $src '*') $dst -Recurse -Force
  # 只删除抽离目录里的排除子目录，原项目不受影响
  foreach ($x in $excludeDirs) {
    Get-ChildItem $dst -Recurse -Directory -Filter $x | Remove-Item -Recurse -Force
  }
}
function Copy-Files($srcDir, $dst, [string[]]$names) {
  New-Item -ItemType Directory -Force $dst | Out-Null
  foreach ($n in $names) {
    $p = Join-Path $srcDir $n
    if (Test-Path $p) { Copy-Item $p $dst -Force } else { Write-Warning "missing: $p" }
  }
}

# ---------- 投放 AI 数据分析助手（Copilot Agent） ----------
# 后端：ai 包（排除属于"AI 前贴视频生成"的 prerolljob / seedance / portrait）
Copy-Dir "$putin\ai" "$dest\copilot\backend\ai" @('prerolljob', 'seedance', 'portrait')
Copy-Dir "$putin\datasource\copilot" "$dest\copilot\backend\datasource-copilot"
Copy-Dir "$putinRes\prompts" "$dest\copilot\backend\resources\prompts"
Copy-Dir "$putinRes\ai" "$dest\copilot\backend\resources\ai"
Copy-Files "$putinRes\mapper" "$dest\copilot\backend\resources\mapper" @('CampaignAiReportMapper.xml')
# 前端
Copy-Dir "$web\views\smart\ai-analyst" "$dest\copilot\frontend\views\smart\ai-analyst"
Copy-Dir "$web\layouts\modules\global-ai-assistant" "$dest\copilot\frontend\layouts\modules\global-ai-assistant"
Copy-Files "$web\service\api\content" "$dest\copilot\frontend\service\api\content" @('ai-analyst.ts', 'ai-analyst.tracking.test.ts')
# 建表脚本
Copy-Files "$admin\docs\sql" "$dest\copilot\sql" @(
  'ai-analyst.sql', 'ai-message-query-spec-mediumtext.sql', 'ai_audit.sql', 'ai_audit_charset_fix_utf8mb4.sql',
  'ai_f24_optional_unique_index.sql', 'ai_f24_table_feedback_and_dislike_reason.sql',
  'ai_f3_request_log_features.sql', 'ai_feedback_add_copy_group.sql')

# ---------- 二创工作台（含创作助手 drama-agent 调用侧） ----------
Copy-Dir "$putin\recreate" "$dest\recreate\backend\recreate"
Copy-Dir $job "$dest\recreate\backend\job-recreate"
Copy-Dir "$web\views\content\deliver\derivative-work" "$dest\recreate\frontend\views\content\deliver\derivative-work"
Copy-Files "$web\service\api\content" "$dest\recreate\frontend\service\api\content" @(
  'derivative-work.ts', 'derivative-work-canvas.ts', 'derivative-work-light-edit.ts', 'derivative-work-preroll.ts',
  'derivative-work-project.ts', 'personal-asset.ts', 'recreate-assistant.ts', 'recreate-assistant-frame.ts')
Copy-Files "$web\service\api\content\deliver" "$dest\recreate\frontend\service\api\content\deliver" @('recreatePoints.ts')
Copy-Files "$admin\docs\sql" "$dest\recreate\sql" @('recreate_assistant.sql', 'recreate_generate.sql', 'recreate_points.sql')

# 统计
$count = (Get-ChildItem $dest -Recurse -File | Where-Object Name -ne '_robocopy.log').Count
"extracted files: $count" | Out-File "$dest\_summary.txt" -Encoding utf8
Get-ChildItem $dest -Directory -Recurse -Depth 2 | ForEach-Object {
  $n = (Get-ChildItem $_.FullName -Recurse -File).Count
  "$($_.FullName.Substring($dest.Length + 1))  files=$n"
} | Out-File "$dest\_summary.txt" -Append -Encoding utf8
