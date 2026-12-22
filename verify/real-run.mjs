// 真实模型评测：重新构建并重启 web → 重启 node-llama-cpp → 重置数据 → 清限流 → real-eval.ts，结果写入 real-run.log
import { execSync } from 'node:child_process'
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
const out = new URL('./real-run.log', import.meta.url)
writeFileSync(out, `开始 ${new Date().toISOString()}\n`)
const steps = []
if (process.argv[2] === 'build') {
  const pid = new URL('../.runtime/web.pid', import.meta.url)
  if (existsSync(pid)) { try { execSync(`taskkill /PID ${readFileSync(pid, 'utf8').trim()} /T /F`, { stdio: 'ignore' }) } catch { /* 已退出 */ } }
  steps.push(['npx nuxt typecheck', '../web/'], ['npx nuxt build', '../web/'], ['node start-local.mjs web', './'], ['node swap-llm.mjs', './'])
}
steps.push(['npx tsx prisma/seed.ts', '../web/'], ['node clear-rate.mjs', './'], ['npx tsx scripts/real-eval.ts', '../web/'])
for (const [cmd, cwd] of steps) {
  appendFileSync(out, `== ${cmd}\n`)
  try {
    const r = execSync(cmd, { cwd: new URL(cwd, import.meta.url), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
    appendFileSync(out, (cmd.includes('real-eval') ? r : r.split('\n').slice(-5).join('\n')) + '\n')
  } catch (e) {
    appendFileSync(out, `FAILED ${cmd}\n${(e.stdout ?? '').toString().slice(-4000)}\n${(e.stderr ?? '').toString().split('\n').filter(l => !l.includes('vue-router/volar')).slice(0, 30).join('\n')}\n`)
    if (/typecheck|build/.test(cmd)) break
  }
  if (cmd.includes('swap-llm')) await new Promise(r => setTimeout(r, 12000)) // 等模型加载
}
appendFileSync(out, `RUN_DONE ${new Date().toISOString()}\n`)
