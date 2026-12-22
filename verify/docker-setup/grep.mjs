// 用法：node grep.mjs <正则> <文件或目录...>  结果写入 verify/grep.txt
import fs from 'node:fs'
import path from 'node:path'
const [re, ...targets] = process.argv.slice(2)
const rx = new RegExp(re, 'i')
const out = []
const skip = new Set(['node_modules', '.nuxt', '.output', '.data', 'generated', '.git'])
function scan(p) {
  const st = fs.statSync(p)
  if (st.isDirectory()) { for (const e of fs.readdirSync(p)) if (!skip.has(e)) scan(path.join(p, e)); return }
  if (st.size > 2e6) return
  const lines = fs.readFileSync(p, 'utf8').split('\n')
  lines.forEach((l, i) => { if (rx.test(l)) out.push(`${p}:${i + 1}: ${l.slice(0, 240)}`) })
}
for (const t of targets) scan(t)
fs.writeFileSync('c:/project2/agent/verify/grep.txt', out.join('\n') || '(no match)')
