/** 简易 grep（参数从 verify/gl-job.json 读，避开命令行转义）：{ "file": "...", "out": "...", "pattern": "正则" } → 输出 "行号: 内容"（每行截 220 字） */
import { readFileSync, writeFileSync } from 'node:fs'
const { file, out, pattern, maxLen = 220 } = JSON.parse(readFileSync('C:/project2/agent/verify/gl-job.json', 'utf8'))
const re = new RegExp(pattern)
const lines = readFileSync(file, 'utf8').split(/\r?\n/)
const res = []
lines.forEach((l, i) => { if (re.test(l)) res.push(`${i + 1}: ${l.slice(0, maxLen)}`) })
writeFileSync(out, `total=${lines.length}\n${res.join('\n')}\n`)
