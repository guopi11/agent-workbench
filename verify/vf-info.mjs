import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
const root = 'C:/project2/agent/web/node_modules/@vue-flow/core'
const out = []
out.push('version ' + JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).version)
const walk = d => readdirSync(d, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]))
for (const f of walk(path.join(root, 'dist')).filter(f => f.endsWith('.d.ts'))) {
  const lines = readFileSync(f, 'utf8').split('\n')
  lines.forEach((l, i) => { if (/selectionChange|selection-change|SelectionChange/.test(l)) out.push(`${path.relative(root, f)}:${i + 1}: ${l.trim().slice(0, 200)}`) })
}
writeFileSync('C:/project2/agent/verify/vf-info.txt', out.join('\n'))
