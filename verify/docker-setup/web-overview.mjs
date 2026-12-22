// 新项目现状：prisma 模型清单、app 页面与组件、server 目录、package.json 依赖。结果写到 web-overview.log
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
const W = 'C:/project2/agent/web'
const out = []
const schema = readFileSync(join(W, 'prisma/schema.prisma'), 'utf8')
out.push('#### prisma models')
for (const m of schema.matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)) {
  const fields = m[2].split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('//') && !l.startsWith('///') && !l.startsWith('@@')).map(l => l.split(/\s+/).slice(0, 2).join(':'))
  out.push(`  ${m[1]}: ${fields.join(', ')}`)
}
function tree(d, depth = 0, max = 4) {
  for (const e of readdirSync(d, { withFileTypes: true })) {
    if (/^(node_modules|\.nuxt|\.output|generated|\.data)$/.test(e.name)) continue
    const p = join(d, e.name)
    if (e.isDirectory()) { out.push(`${'  '.repeat(depth + 1)}${e.name}/`); if (depth < max) tree(p, depth + 1, max) }
    else out.push(`${'  '.repeat(depth + 1)}${e.name}  ${readFileSync(p, 'utf8').split('\n').length}`)
  }
}
for (const d of ['app', 'server', 'shared', 'scripts']) { out.push(`\n#### ${d}/`); tree(join(W, d)) }
const pkg = JSON.parse(readFileSync(join(W, 'package.json'), 'utf8'))
out.push('\n#### package.json')
out.push(JSON.stringify({ scripts: pkg.scripts, dependencies: pkg.dependencies, devDependencies: pkg.devDependencies }, null, 1))
out.push('\n#### nuxt.config.ts')
out.push(readFileSync(join(W, 'nuxt.config.ts'), 'utf8'))
writeFileSync(new URL('./web-overview.log', import.meta.url), out.join('\n'))
