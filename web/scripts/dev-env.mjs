// 用指定的 env 文件执行迁移 / 种子 / 冒烟测试（二期子代理的独立开发环境）。
//   node scripts/dev-env.mjs s1 migrate     # prisma migrate deploy（DATABASE_URL 取自 .env.s1）
//   node scripts/dev-env.mjs s1 seed        # tsx prisma/seed.ts
//   node scripts/dev-env.mjs s1 all         # migrate + seed
//   node scripts/dev-env.mjs s1 smoke       # SKIP_LLM=1 冒烟测试，BASE_URL=http://localhost:310N
//   node scripts/dev-env.mjs s1 check       # 一期地基验证（scripts/foundation-check.ts）
//   node scripts/dev-env.mjs main all       # 主库（.env）
// 开发服务器：npx nuxt dev --dotenv .env.s1 --port 3101
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const [name = 'main', action = 'all'] = process.argv.slice(2)
const file = name === 'main' ? '.env' : `.env.${name}`
const env = { ...process.env }
for (const line of readFileSync(path.join(root, file), 'utf8').split(/\r?\n/)) {
  const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line)
  if (m) env[m[1]] = m[2].replace(/^"(.*)"$/, '$1')
}
const port = name === 'main' ? '3000' : `310${name.replace(/\D/g, '')}`
// Windows 上 .cmd 不能直接 spawn，经 cmd.exe 调用（参数都是固定字面量，没有用户输入）
const [cmd, pre] = process.platform === 'win32' ? ['cmd.exe', ['/d', '/s', '/c', 'npx']] : ['npx', []]
const run = (args, extra = {}) => {
  console.log(`[dev-env ${name}] ${args.join(' ')}`)
  const t = Date.now()
  const r = spawnSync(cmd, [...pre, ...args], { cwd: root, env: { ...env, ...extra }, stdio: 'inherit' })
  console.log(`[dev-env ${name}] exit ${r.status}，耗时 ${((Date.now() - t) / 1000).toFixed(1)} 秒`)
  if (r.status !== 0) process.exit(r.status ?? 1)
}
if (action === 'migrate' || action === 'all') run(['prisma', 'migrate', 'deploy'])
if (action === 'seed' || action === 'all') run(['tsx', 'prisma/seed.ts'])
if (action === 'smoke') run(['tsx', 'scripts/smoke-test.ts'], { SKIP_LLM: '1', BASE_URL: env.BASE_URL || `http://localhost:${port}` })
// 一期地基验证（媒体 Range、上传、种子媒体、可分离音频、mock 生成 mp4）
if (action === 'check') run(['tsx', 'scripts/foundation-check.ts'], { BASE_URL: env.BASE_URL || `http://localhost:${port}` })
