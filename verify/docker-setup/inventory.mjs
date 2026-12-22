// 盘点 S1/S2/S3 归属目录下的实际文件数和行数，结果写 verify/inventory.txt
import { readdirSync, readFileSync, statSync, existsSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'

const WEB = 'C:/project2/agent/web'
const groups = {
  S1: [
    'server/api/recreate/export', 'server/api/recreate/light-edit', 'server/api/bgm', 'server/api/font-template',
    'server/api/font-favorite', 'server/api/subtitle', 'server/api/separation', 'server/api/languages.get.ts',
    'server/api/product-lines.get.ts', 'server/lightedit', 'server/plugins/lightedit-worker.ts',
    'prisma/seed-lightedit.ts',
  ],
  S2: [
    'app/components/light-edit', 'app/composables/light-edit', 'app/utils/light-edit',
    'app/components/recreate/confirm-storage', 'app/pages/recreate', 'app/components/recreate', 'public/light-edit',
  ],
  S3: [
    'server/api/ai-video', 'server/api/patch-library', 'server/aivideo', 'server/plugins/aivideo-worker.ts',
    'app/pages/material-recreation', 'app/pages/patch-library', 'app/components/material-recreation',
    'app/components/patch-library', 'app/composables/aivideo', 'prisma/seed-aivideo.ts',
  ],
  scripts: ['scripts'],
}

function walk(p, out = []) {
  if (!existsSync(p)) return out
  const st = statSync(p)
  if (st.isFile()) { out.push(p); return out }
  for (const n of readdirSync(p)) {
    if (n === 'node_modules' || n === '.data' || n === '.nuxt' || n === '.output') continue
    walk(join(p, n), out)
  }
  return out
}

const lines = []
for (const [g, paths] of Object.entries(groups)) {
  lines.push(`\n===== ${g} =====`)
  for (const rel of paths) {
    const abs = join(WEB, rel)
    if (!existsSync(abs)) { lines.push(`${rel}: (不存在)`); continue }
    const files = walk(abs)
    let total = 0
    const detail = []
    for (const f of files) {
      let n = 0
      try { n = readFileSync(f, 'utf8').split('\n').length } catch {}
      total += n
      detail.push(`    ${relative(WEB, f).replace(/\\/g, '/')} (${n})`)
    }
    lines.push(`${rel}: ${files.length} 个文件, ${total} 行`)
    if (g === 'scripts' || files.length <= 40) lines.push(...detail)
  }
}
writeFileSync('C:/project2/agent/verify/inventory.txt', lines.join('\n') + '\n')
console.log('done')
