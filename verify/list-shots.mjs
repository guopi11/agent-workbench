// 列出正在运行的验证脚本进程，写到 list-shots.log
import { execSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
const rows = execSync('wmic process where "name=\'node.exe\'" get ProcessId,CommandLine /format:csv', { encoding: 'utf8' })
  .split(/\r?\n/).filter(l => /real-run|final\.mjs|cycle\.mjs|ui-run|llama-ollama|index\.mjs|fake-ollama/.test(l)).map(l => l.replace(/^[^,]*,/, '').slice(0, 200))
writeFileSync(new URL('./list-shots.log', import.meta.url), `${new Date().toISOString()}\n${rows.join('\n') || 'none'}`)
