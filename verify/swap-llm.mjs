// 停掉 11434 上现有的模型服务（按 .runtime/ollama.pid），换成另一个实现：
//   node swap-llm.mjs        → node-llama-cpp 跑真实 Qwen（llama-ollama.mjs）
//   node swap-llm.mjs fake   → 固定剧本的假模型（fake-ollama.mjs），用于回归测试
// 等到 /api/tags 可访问后才退出（最多 180 秒）
import { execSync, spawn } from 'node:child_process'
import { existsSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
const RT = fileURLToPath(new URL('../.runtime/', import.meta.url))
const pidFile = `${RT}ollama.pid`
const script = process.argv[2] === 'fake' ? 'fake-ollama.mjs' : 'llama-ollama.mjs'
const out = []
if (existsSync(pidFile)) {
  try { execSync(`taskkill /PID ${readFileSync(pidFile, 'utf8').trim()} /T /F`, { stdio: 'ignore' }); out.push('stopped old llm') } catch { out.push('old llm not running') }
}
await new Promise(r => setTimeout(r, 1500))
const log = openSync(`${RT}ollama.log`, 'a')
const child = spawn(process.execPath, [fileURLToPath(new URL(`./${script}`, import.meta.url))], { detached: true, stdio: ['ignore', log, log], windowsHide: true, cwd: fileURLToPath(new URL('.', import.meta.url)) })
child.unref()
writeFileSync(pidFile, String(child.pid))
out.push(`started ${script} pid=${child.pid}`)

const deadline = Date.now() + 180_000
let ready = false
while (Date.now() < deadline) {
  try {
    const r = await fetch('http://127.0.0.1:11434/api/tags')
    if (r.ok) { ready = true; break }
  } catch { /* 还没起来 */ }
  await new Promise(r => setTimeout(r, 1000))
}
out.push(ready ? 'ready' : 'NOT READY after 180s')
writeFileSync(new URL('./swap-llm.log', import.meta.url), out.join('\n'))
console.log(out.join('\n'))
if (!ready) process.exit(1)
