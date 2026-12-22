/** 查主库（Docker）最近的导出任务：状态、渲染阶段、warnings、错误。用法：node verify/q-export.mjs [库名，默认 agent] */
import { createRequire } from 'node:module'
import { writeFileSync } from 'node:fs'
const require = createRequire('C:/project2/agent/web/package.json')
const pg = require('pg')
const db = process.argv[2] ?? 'agent'
const c = new pg.Client({ connectionString: `postgresql://agent:agent@127.0.0.1:5432/${db}` })
await c.connect()
const r = await c.query(`SELECT id, "taskNo", status, "renderStage", progress, "errorMessage", "resultMeta", "createdAt" FROM "ExportTask" ORDER BY id DESC LIMIT 4`)
const out = r.rows.map(x => JSON.stringify({ id: x.id, taskNo: x.taskNo, status: x.status, stage: x.renderStage, progress: x.progress, err: x.errorMessage?.slice(0, 300), meta: x.resultMeta }, null, 1)).join('\n---\n')
writeFileSync('C:/project2/agent/verify/q-export.out', `db=${db}\n${out}\n`)
await c.end()
