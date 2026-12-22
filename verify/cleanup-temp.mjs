// 删除排查过程中的临时脚本与日志（只删列出的文件）
import { rmSync } from 'node:fs'
const files = [
  'probe.mjs', 'probe.log', 'probe2.mjs', 'probe2.log', 'probe3.mjs', 'probe3.log', 'size.mjs', 'size.log',
  'grep.mjs', 'grep.log', 'sql.mjs', 'sql.log', 'ps.mjs', 'ps.log', 'http.mjs', 'http.log', 'kill-fetch.mjs',
  'errors.mjs', 'errors.log', 'run-smoke.mjs', 'smoke.log', 'build-web.mjs', 'build-web.log', 'verify.log',
  'probe3.mjs.out', 'fetch-runtime.mjs.out', 'start-local.mjs.out', 'cycle.mjs.out', 'final.mjs.out', 'run-smoke.mjs.out', 'build-web.mjs.out',
  '../scripts/cleanup-temp.mjs'
]
for (const f of files) rmSync(new URL(`./${f}`, import.meta.url), { force: true })
console.log('cleaned')
