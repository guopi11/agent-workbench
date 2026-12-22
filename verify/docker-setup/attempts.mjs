// 查最近的 QWEN_LOCAL 调用记录（原始返回、耗时、错误），结果写 verify/attempts.txt。用法：node attempts.mjs [库名=agent_s1] [条数=6]
import { createRequire } from 'node:module'
import { writeFileSync } from 'node:fs'
const require = createRequire(new URL('../../web/package.json', import.meta.url))
const pg = require('pg')
const db = process.argv[2] ?? 'agent_s1'
const n = Number(process.argv[3] ?? 6)
const c = new pg.Client({ connectionString: `postgresql://agent:agent@127.0.0.1:5432/${db}` })
await c.connect()
const r = await c.query(`SELECT id, "taskId", operation, "attemptNo", status, "errorMessage", "usageJson", "requestSummary", left("responseSummary"::text, 1500) AS resp FROM "AiVideoProviderAttempt" WHERE provider = 'QWEN_LOCAL' ORDER BY id DESC LIMIT $1`, [n])
const out = r.rows.map(x => JSON.stringify(x, null, 1)).join('\n-----\n')
writeFileSync('C:/project2/agent/verify/attempts.txt', out + '\n')
await c.end()
console.log('done', r.rows.length)
