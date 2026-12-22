// 可选重新构建并重启 web → 重置数据 → 清限流 → 浏览器界面测试；node ui-run.mjs build
import { execSync } from 'node:child_process'
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
const out = new URL('./ui-run.log', import.meta.url)
writeFileSync(out, '')
const steps = []
if (process.argv[2] === 'build') {
  const pid = new URL('../.runtime/web.pid', import.meta.url)
  if (existsSync(pid)) { try { execSync(`taskkill /PID ${readFileSync(pid, 'utf8').trim()} /T /F`, { stdio: 'ignore' }) } catch { /* 已退出 */ } }
  steps.push(['npx nuxt typecheck', '../web/'], ['npx nuxt build', '../web/'], ['node start-local.mjs web', './'])
}
steps.push(['npx tsx prisma/seed.ts', '../web/'], ['node clear-rate.mjs', './'], ['node ui-test.mjs', './'])
for (const [cmd, cwd] of steps) {
  appendFileSync(out, `== ${cmd}\n`)
  try { appendFileSync(out, execSync(cmd, { cwd: new URL(cwd, import.meta.url), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, FAKE_LLM: '1' } }).split('\n').slice(-8).join('\n') + '\n') }
  catch (e) { appendFileSync(out, `FAILED ${cmd}\n${(e.stdout ?? '').toString().slice(-3000)}\n${(e.stderr ?? '').toString().split('\n').filter(l => !l.includes('vue-router/volar')).slice(0, 30).join('\n')}\n`); if (cmd.includes('typecheck') || cmd.includes('build')) break }
}
appendFileSync(out, 'RUN_DONE\n')
