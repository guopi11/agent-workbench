# 触发计划任务 AgentDockerSetup 并把结果写到 trigger.log（纯 ASCII）
$o = @("now=$(Get-Date -Format s)")
try {
  $t = Get-ScheduledTask -TaskName AgentDockerSetup -ErrorAction Stop
  $o += "state before: $($t.State)"
  if ($t.State -ne 'Running') { Start-ScheduledTask -TaskName AgentDockerSetup; $o += 'started' }
  Start-Sleep -Seconds 3
  $o += "state after: $((Get-ScheduledTask -TaskName AgentDockerSetup).State)"
  $i = Get-ScheduledTaskInfo -TaskName AgentDockerSetup
  $o += "lastRun=$($i.LastRunTime) lastResult=$($i.LastTaskResult)"
} catch {
  $o += "ERROR $($_.Exception.Message)"
}
$o | Set-Content (Join-Path $PSScriptRoot 'trigger.log')
