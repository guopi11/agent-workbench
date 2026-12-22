import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
const W = 'c:/project2/agent/web'
const out = []
const skip = /^(node_modules|generated|\.nuxt|\.output|\.data|\.git|migrations)$/
function grep(p, re, label) {
  let s
  try { s = statSync(p) } catch { return }
  if (s.isDirectory()) { for (const e of readdirSync(p)) if (!skip.test(e)) grep(join(p, e), re, label); return }
  if (!/\.(ts|vue|mjs)$/.test(p)) return
  readFileSync(p, 'utf8').split('\n').forEach((l, i) => { if (re.test(l)) out.push(`[${label}] ${p.replace(/\\/g, '/').replace(W + '/', '')}:${i + 1}: ${l.trim().slice(0, 200)}`) })
}
grep(join(W, 'app'), /api\/recreate\/projects/, 'fe-projects')
grep(join(W, 'app'), /assistant\/(threads|runs|interactions|skills)/, 'fe-assistant')
grep(join(W, 'app'), /uiContext|openComposer/, 'fe-uiContext')
writeFileSync('c:/project2/agent/verify/docD-job.txt', out.join('\n'))
