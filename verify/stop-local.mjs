// 停止 start-local.mjs 启动的服务（按记录的 pid 结束进程树）
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { execSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const RT = fileURLToPath(new URL('../.runtime/', import.meta.url))
for (const name of ['web', 'ollama', 'redis', 'postgres']) {
  const f = `${RT}${name}.pid`
  if (!existsSync(f)) continue
  const pid = readFileSync(f, 'utf8').trim()
  try {
    if (name === 'postgres') execSync(`"${RT}postgres\\pgsql\\bin\\pg_ctl.exe" -D "${RT}pgdata" stop -m fast`, { stdio: 'ignore' })
    else execSync(`taskkill /PID ${pid} /T /F`, { stdio: 'ignore' })
    console.log(`stopped ${name} (${pid})`)
  } catch { console.log(`${name} 未在运行`) }
  rmSync(f, { force: true })
}
