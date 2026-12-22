import { readFileSync, writeFileSync } from 'node:fs'
const lines = readFileSync('C:/project2/agent/docs/design/lightedit-aivideo.md', 'utf8').split(/\r?\n/)
const out = [`lines=${lines.length}`]
lines.forEach((l, i) => { if (/^#{1,3} /.test(l)) out.push(`${i}: ${l.slice(0, 110)}`) })
writeFileSync(new URL('./headings2.log', import.meta.url), out.join('\n'))
