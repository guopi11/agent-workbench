// 起临时 PGlite → 在 web 目录跑 scripts/verify-db.ts（迁移 + 种子 + 报表 SQL 校验）→ 退出
// 用法：node run.mjs   结果写入 verify.log
import { spawn } from 'node:child_process'
import { createWriteStream } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'

const log = createWriteStream(new URL('./verify.log', import.meta.url))
const db = await PGlite.create()
const server = new PGLiteSocketServer({ db, port: 5433, host: '127.0.0.1', maxConnections: 20 })
await server.start()
log.write('PGLITE_READY\n')

const webDir = new URL('../web/', import.meta.url)
const child = spawn('npx tsx scripts/verify-db.ts', {
  cwd: webDir,
  shell: true,
  env: { ...process.env, DATABASE_URL: 'postgresql://postgres:postgres@127.0.0.1:5433/postgres?sslmode=disable', SEED_BATCH: '200' }
})
child.stdout.pipe(log, { end: false })
child.stderr.pipe(log, { end: false })
const timer = setTimeout(() => { log.write('\nTIMEOUT\n'); child.kill() }, 10 * 60_000)
child.on('exit', async code => {
  clearTimeout(timer)
  log.write(`\nEXIT=${code}\n`)
  await server.stop()
  await db.close()
  log.end(() => process.exit(code ?? 1))
})
