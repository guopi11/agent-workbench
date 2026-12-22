// 检查三个子代理是否已经开工：看新文件、todo/report、dev server 端口、docs 目录。结果写到 state-check.log
import { existsSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import net from 'node:net'

const W = 'C:/project2/agent/web'
const out = [`now=${new Date().toISOString()}`]
const recent = (dir, minutes = 90) => {
  const res = []
  const walk = d => {
    let es; try { es = readdirSync(d, { withFileTypes: true }) } catch { return }
    for (const e of es) {
      if (/^(node_modules|\.nuxt|\.output|\.data|generated)$/.test(e.name)) continue
      const p = join(d, e.name)
      if (e.isDirectory()) walk(p)
      else { const m = statSync(p).mtimeMs; if (Date.now() - m < minutes * 60000) res.push(`${new Date(m).toISOString().slice(11, 19)} ${p.replace('C:/project2/agent/', '')}`) }
    }
  }
  walk(dir)
  return res.sort()
}
for (const f of ['docs/design/todo-s1.md', 'docs/design/todo-s2.md', 'docs/design/todo-s3.md', 'docs/design/s1-report.md', 'docs/design/s2-report.md', 'docs/design/s3-report.md']) {
  out.push(`${f}: ${existsSync(join('C:/project2/agent', f)) ? 'EXISTS' : '-'}`)
}
out.push('\n#### files modified in the last 90 min (excluding node_modules/.data)')
for (const d of ['C:/project2/agent/web', 'C:/project2/agent/docs', 'C:/project2/agent/verify']) out.push(...recent(d).slice(-60))
const port = p => new Promise(r => { const s = net.connect(p, '127.0.0.1'); s.setTimeout(1500); s.on('connect', () => { s.destroy(); r('LISTEN') }); s.on('error', () => r('closed')); s.on('timeout', () => { s.destroy(); r('timeout') }) })
out.push('\n#### ports')
for (const p of [3000, 3101, 3102, 3103, 5432, 6379, 11434]) out.push(`${p}: ${await port(p)}`)
out.push('\n#### docs dir')
for (const d of ['C:/project2/agent/docs', 'C:/project2/agent/docs/design', 'C:/project2/agent/docs/analysis', 'C:/project2/agent/docs/modules']) {
  out.push(`${d}: ${existsSync(d) ? readdirSync(d).join(', ') : '(missing)'}`)
}
writeFileSync(new URL('./state-check.log', import.meta.url), out.join('\n'))
