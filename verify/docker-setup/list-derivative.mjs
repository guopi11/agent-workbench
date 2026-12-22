// 列出二创工作台前端目录结构，并查找 workflow / light-edit 在页面和接口里的入口。结果写到 list-derivative.log
import { readdirSync, readFileSync, statSync, writeFileSync, existsSync } from 'node:fs'
import { join, relative } from 'node:path'

const web = 'C:/project2/shorttv-adsputin-manager/shorttv-adsputin-manager-web/src'
const base = join(web, 'views/content/deliver/derivative-work')
const out = []

function tree(dir, depth = 0) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.isDirectory()) { out.push(`${'  '.repeat(depth)}${e.name}/`); if (depth < 4) tree(p, depth + 1) }
    else out.push(`${'  '.repeat(depth)}${e.name}  ${(statSync(p).size / 1024).toFixed(1)}KB`)
  }
}
out.push(`#### tree ${base}`)
tree(base)

// API files for recreate
out.push('\n#### api dirs mentioning recreate / derivative / workflow / light-edit')
function* walk(dir) { for (const e of readdirSync(dir, { withFileTypes: true })) { const p = join(dir, e.name); if (e.isDirectory()) yield* walk(p); else yield p } }
for (const f of walk(join(web, 'service/api'))) {
  if (/recreate|derivative|workflow|light|aigc|edit/i.test(f)) out.push(`  ${relative(web, f)}  ${(statSync(f).size / 1024).toFixed(1)}KB`)
}

// where the derivative-work pages reference workflow / light-edit / aigc
out.push('\n#### references inside derivative-work')
for (const f of walk(base)) {
  if (!/\.(vue|ts)$/.test(f)) continue
  const lines = readFileSync(f, 'utf8').split(/\r?\n/)
  lines.forEach((l, i) => {
    if (/workflow|工作流|light-?edit|轻加工|aigc|AIGC|LightEdit|Workflow/.test(l)) out.push(`  ${relative(base, f)}:${i + 1}: ${l.trim().slice(0, 150)}`)
  })
}

// routes
out.push('\n#### routes mentioning derivative / light-edit / workflow')
for (const f of walk(join(web, 'router'))) {
  const lines = readFileSync(f, 'utf8').split(/\r?\n/)
  lines.forEach((l, i) => { if (/derivative|light-edit|light_edit|workflow|aigc/i.test(l)) out.push(`  ${relative(web, f)}:${i + 1}: ${l.trim().slice(0, 150)}`) })
}
writeFileSync(new URL('./list-derivative.log', import.meta.url), out.join('\n'))
