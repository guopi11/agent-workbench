import fs from 'node:fs'
import path from 'node:path'
const dir = 'c:/project2/agent/docs/analysis'
const out = []
for (const f of fs.readdirSync(dir)) {
  const lines = fs.readFileSync(path.join(dir, f), 'utf8').split('\n')
  out.push(`=== ${f} (${lines.length} lines)`)
  lines.forEach((l, i) => { if (/^#{1,4} /.test(l)) out.push(`${i + 1}: ${l}`) })
}
fs.writeFileSync('c:/project2/agent/verify/docs-headings.txt', out.join('\n'))
