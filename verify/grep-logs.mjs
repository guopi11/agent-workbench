/** 从 verify/web-logs.txt 里挑出报错相关的行写到 verify/web-logs-err.txt（只看错误，不整份读） */
import { readFileSync, writeFileSync } from 'node:fs'
const t = readFileSync('C:/project2/agent/verify/web-logs.txt', 'utf8').split(/\r?\n/)
const out = []
t.forEach((l, i) => { if (!l.includes('[h3]') && /error|Error|失败|异常|ECONN|timeout|WARN|warn|at /.test(l)) out.push(`${i}: ${l.slice(0, 300)}`) })
writeFileSync('C:/project2/agent/verify/web-logs-err.txt', `lines=${t.length}\n${out.slice(0, 80).join('\n')}\n`)
