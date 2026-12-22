import fs from 'node:fs'
import path from 'node:path'

const dir = 'c:/project2/agent/docs/modules/lightedit'
const out = []
const fileMap = new Map()
const apiMap = new Map()
const tableMap = new Map()
for (const f of fs.readdirSync(dir).sort()) {
  const t = fs.readFileSync(path.join(dir, f), 'utf8')
  const m = t.match(/^---\r?\n([\s\S]*?)\r?\n---/)
  if (!m) { out.push(`${f}: NO FRONT MATTER`); continue }
  const fm = m[1]
  const owner = (fm.match(/^owner:\s*(.*)$/m) || [])[1]
  const updated = (fm.match(/^updated:\s*(.*)$/m) || [])[1]
  const type = (fm.match(/^type:\s*(\S+)/m) || [])[1]
  const lines = t.split(/\r?\n/)
  const heads = lines.filter(l => /^## /.test(l))
  const last = heads[heads.length - 1]
  out.push(`${f}  type=${type} owner=${owner} updated=${updated} lines=${lines.length} lastH2=${last}`)
  const sect = (name) => {
    const re = new RegExp(`^${name}:\\s*\\r?\\n((?:[ \\t]+-.*\\r?\\n?)+)`, 'm')
    const mm = fm.match(re)
    return mm ? mm[1].split(/\r?\n/).map(s => s.replace(/^\s*-\s*/, '').trim()).filter(Boolean) : []
  }
  for (const x of sect('files')) { if (!fileMap.has(x)) fileMap.set(x, []); fileMap.get(x).push(f) }
  for (const x of sect('apis')) { if (!apiMap.has(x)) apiMap.set(x, []); apiMap.get(x).push(f) }
  const tb = (fm.match(/^tables:\s*\[(.*)\]/m) || [])[1]
  if (tb) for (const x of tb.split(',').map(s => s.trim()).filter(Boolean)) { if (!tableMap.has(x)) tableMap.set(x, []); tableMap.get(x).push(f) }
}
out.push('--- FILES')
for (const [k, v] of [...fileMap].sort()) out.push(`${k}  <= ${v.join(', ')}`)
out.push('--- APIS')
for (const [k, v] of [...apiMap].sort()) out.push(`${k}  <= ${v.join(', ')}`)
out.push('--- TABLES')
for (const [k, v] of [...tableMap].sort()) out.push(`${k}  <= ${v.join(', ')}`)
fs.writeFileSync('c:/project2/agent/verify/docA-meta.txt', out.join('\n'), 'utf8')
