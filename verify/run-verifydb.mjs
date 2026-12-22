// 在一个临时库（agent_vdb）里跑 web/scripts/verify-db.ts：它要求空库，会执行初始迁移 + 种子 + 报表查询。
// 其余环境变量沿用 .env.s1（媒体目录等），只把 DATABASE_URL 的库名换成临时库。
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
const env = readFileSync('C:/project2/agent/web/.env.s1', 'utf8')
const m = env.match(/^DATABASE_URL=(.+)$/m)
if (!m) throw new Error('.env.s1 里没有 DATABASE_URL')
const url = m[1].trim().replace(/^["']|["']$/g, '').replace(/\/agent_s1(\?.*)?$/, '/agent_vdb$1')
if (!url.includes('/agent_vdb')) throw new Error('没能把库名换成 agent_vdb')
const r = spawnSync('npx.cmd', ['tsx', '--env-file=.env.s1', 'scripts/verify-db.ts'], {
  cwd: 'C:/project2/agent/web', shell: true, stdio: 'inherit', env: { ...process.env, DATABASE_URL: url }
})
process.exit(r.status ?? 1)
