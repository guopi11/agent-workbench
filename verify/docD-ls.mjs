import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
const W = 'c:/project2/agent/web'
const roots = ['app/pages/recreate', 'app/components/recreate', 'server/agent/recreate', 'server/recreate', 'server/api/recreate', 'shared/canvas.ts', 'server/plugins/generate-worker.ts', 'app/composables/useAssistant.ts', 'app/composables/useRecreateProject.ts']
const out = []
function walk(p) {
  const s = statSync(p)
  if (s.isDirectory()) { for (const e of readdirSync(p)) walk(join(p, e)); return }
  const n = readFileSync(p, 'utf8').split('\n').length
  out.push(relative(W, p).replace(/\\/g, '/') + '  ' + n + ' lines, ' + s.size + ' bytes')
}
for (const r of roots) { try { walk(join(W, r)) } catch (e) { out.push('ERR ' + r + ' ' + e.message) } }
writeFileSync('c:/project2/agent/verify/docD-files.txt', out.join('\n'))
