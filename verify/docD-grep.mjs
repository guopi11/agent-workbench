// 鐢ㄦ硶锛歯ode docD-grep.mjs <杈撳嚭鏂囦欢> <姝ｅ垯> <鏍圭洰褰?> [鏍圭洰褰? ...]
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
const [out, pat, ...roots] = process.argv.slice(2)
const re = new RegExp(pat)
const res = []
const skip = /^(node_modules|generated|\.nuxt|\.output|\.data|\.git|migrations)$/
function walk(p) {
  let s
  try { s = statSync(p) } catch { return }
  if (s.isDirectory()) { for (const e of readdirSync(p)) if (!skip.test(e)) walk(join(p, e)); return }
  if (!/\.(ts|vue|mjs|prisma|md|json)$/.test(p)) return
  const lines = readFileSync(p, 'utf8').split('\n')
  lines.forEach((l, i) => { if (re.test(l)) res.push(`${p.replace(/\\/g, '/').replace('c:/project2/agent/', '')}:${i + 1}: ${l.trim().slice(0, 200)}`) })
}
for (const r of roots) walk(r)
writeFileSync(out, res.join('\n') || '(no match)')

