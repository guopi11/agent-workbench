// S2：跑 nuxt typecheck，结果写 s2-tc.log；只列与 S2 文件相关的错误到 s2-tc-mine.log
import { spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'

const r = spawnSync('npx.cmd', ['nuxt', 'typecheck'], { cwd: 'C:/project2/agent/web', encoding: 'utf8', shell: true, env: { ...process.env, NUXT_TELEMETRY_DISABLED: '1' }, maxBuffer: 64 * 1024 * 1024 })
const out = `${r.stdout}\n${r.stderr}`
writeFileSync('C:/project2/agent/verify/s2-tc.log', `${out}\nexit ${r.status}\n`)
const mine = out.split('\n').filter(l => /error TS/.test(l) && /(light-edit|confirm-storage|pages[\\/]recreate|components[\\/]recreate|lightedit-unit)/.test(l))
const others = out.split('\n').filter(l => /error TS/.test(l) && !mine.includes(l))
writeFileSync('C:/project2/agent/verify/s2-tc-mine.log', `exit ${r.status}\nmine ${mine.length}\n${mine.join('\n')}\n\nothers ${others.length}\n${others.slice(0, 60).join('\n')}\n`)
