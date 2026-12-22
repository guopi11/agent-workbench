// 最终回归：确保 web 在运行 → 重置数据 → 冒烟测试 → 重置数据 → 扩展测试，结果写入 final.log
import { execSync } from 'node:child_process'
import { appendFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
const HERE = fileURLToPath(new URL('.', import.meta.url))
const WEB = fileURLToPath(new URL('../web/', import.meta.url))
const LOG = fileURLToPath(new URL('./final.log', import.meta.url))
writeFileSync(LOG, `开始 ${new Date().toISOString()}\n`)
const run = (name, cmd, cwd) => {
  appendFileSync(LOG, `\n== ${name}\n`)
  try { appendFileSync(LOG, execSync(cmd, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, FAKE_LLM: '1' } })) }
  catch (e) { appendFileSync(LOG, `${e.stdout ?? ''}\n${e.stderr ?? ''}\nFAILED\n`) }
}
const wait = async () => run('清除限流计数', 'node clear-rate.mjs', HERE)

run('启动 web（已在运行则跳过）', 'node start-local.mjs web', HERE)
appendFileSync(LOG, execSync('type ..\\.runtime\\start.log', { cwd: HERE, encoding: 'utf8', shell: 'cmd.exe' }))
run('重置数据', 'npx tsx prisma/seed.ts', WEB)
await wait()
run('冒烟测试', 'npx tsx scripts/smoke-test.ts', WEB)
run('重置数据', 'npx tsx prisma/seed.ts', WEB)
await wait()
run('扩展测试', 'npx tsx scripts/e2e-extra.ts', WEB)
appendFileSync(LOG, `\nFINAL_DONE ${new Date().toISOString()}\n`)
