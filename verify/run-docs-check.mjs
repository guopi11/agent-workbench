/** 跑模块文档校验（--check --strict）并把退出码和摘要写到 verify/docs-check.out（终端输出不可靠时用） */
import { spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
const run = args => spawnSync(process.execPath, ['scripts/docs-index.mjs', ...args], { cwd: 'C:/project2/agent/web', encoding: 'utf8' })
const gen = run([])
const chk = run(['--check', '--strict'])
writeFileSync('C:/project2/agent/verify/docs-check.out', `generate exit=${gen.status}\ncheck --strict exit=${chk.status}\n${chk.stdout}\n${chk.stderr}\n`)
