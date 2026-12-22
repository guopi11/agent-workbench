// 用法：node grep-ctx.mjs <文件> <正则> <前后字符数> <输出文件>；对压缩成长行的文件按字符窗口取上下文
import { readFileSync, writeFileSync } from 'node:fs'
const [file, pattern, span = '200', out = new URL('./grep-ctx.out', import.meta.url).pathname.slice(1)] = process.argv.slice(2)
const text = readFileSync(file, 'utf8')
const re = new RegExp(pattern, 'g')
const n = Number(span)
const hits = []
let m
while ((m = re.exec(text)) && hits.length < 30) hits.push(`@${m.index}: ${text.slice(Math.max(0, m.index - n), m.index + n).replace(/\s+/g, ' ')}`)
writeFileSync(out, `total=${hits.length}\n${hits.join('\n---\n')}\n`)
