import fs from 'node:fs'
import path from 'node:path'
const root = process.argv[2] || 'c:/project2/agent/web'
const skip = new Set(['node_modules', '.nuxt', '.output', '.data', 'generated', '.git'])
const out = []
function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    if (skip.has(e.name)) continue
    const p = path.join(d, e.name)
    if (e.isDirectory()) walk(p)
    else out.push(path.relative(root, p) + '  ' + fs.statSync(p).size)
  }
}
walk(root)
fs.writeFileSync(process.argv[3] || 'c:/project2/agent/verify/web-files.txt', out.join('\n'))
