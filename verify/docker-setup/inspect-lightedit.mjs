// 轻加工剪辑器规模、接口、外部依赖；以及 "AIGC" 在原项目里的含义。结果写到 inspect-lightedit.log
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'

const web = 'C:/project2/shorttv-adsputin-manager/shorttv-adsputin-manager-web/src'
const admin = 'C:/project2/shorttv-adsputin-manager/shorttv-adsputin-manager-admin'
const mw = 'C:/project2/shorttv-adsputin-manager/media-workflow'
const out = []
function* walk(dir) { let es; try { es = readdirSync(dir, { withFileTypes: true }) } catch { return } for (const e of es) { const p = join(dir, e.name); if (/node_modules|[\\/]target[\\/]|\.git[\\/]/.test(p)) continue; if (e.isDirectory()) yield* walk(p); else yield p } }

// 1. light-edit-volc tree with sizes and line counts
const volc = join(web, 'views/tool/highlight/light-edit-volc')
let totalLines = 0
out.push(`#### ${volc}`)
for (const f of walk(volc)) { const s = readFileSync(f, 'utf8'); const n = s.split('\n').length; totalLines += n; out.push(`  ${relative(volc, f)}  ${n} lines`) }
out.push(`  TOTAL ${totalLines} lines`)

// 2. imports of light-edit-volc/index.vue + header comment
const idx = readFileSync(join(volc, 'index.vue'), 'utf8')
out.push('\n#### light-edit-volc/index.vue imports')
out.push(...idx.split('\n').filter(l => /^\s*import /.test(l)).map(l => '  ' + l.trim()))
out.push('\n#### light-edit-volc/index.vue first 60 lines')
out.push(...idx.split('\n').slice(0, 60).map(l => '  ' + l))

// 3. external SDKs / APIs referenced by the editor (volc, veImageX, ICE, ffmpeg, webcodecs...)
out.push('\n#### SDK / external refs in light-edit-volc')
const refs = new Map()
for (const f of walk(volc)) {
  for (const m of readFileSync(f, 'utf8').matchAll(/(@volcengine[\w/-]*|veplayer|VEPlayer|volc[A-Za-z]*Editor|ICE|webcodecs|ffmpeg|@ffmpeg[\w/-]*|window\.\w+SDK|loadScript\(['"`][^'"`]+|https?:\/\/[\w.-]+(?:\/[\w./-]*)?)/g)) refs.set(m[1], (refs.get(m[1]) ?? 0) + 1)
}
for (const [k, n] of [...refs].sort((a, b) => b[1] - a[1]).slice(0, 40)) out.push(`  ${n}  ${k}`)

// 4. API file for derivative-work light edit
out.push('\n#### service/api/content/derivative-work-light-edit.ts')
out.push(...readFileSync(join(web, 'service/api/content/derivative-work-light-edit.ts'), 'utf8').split('\n').filter(l => /export|url:|method|\/\*\*|\* /.test(l)).map(l => '  ' + l.trim()).slice(0, 90))

// 5. backend controllers that serve light-edit / highlight export / confirm storage
out.push('\n#### backend controllers (admin) mentioning lightEdit / light-edit / export / confirmStorage')
for (const f of walk(join(admin, 'ruoyi-modules'))) {
  if (!/Controller\.java$/.test(f)) continue
  const s = readFileSync(f, 'utf8')
  if (/light|LightEdit|轻加工|highlightExport|confirmStorage|确认入库/i.test(s)) {
    const maps = [...s.matchAll(/@(?:Get|Post|Put|Delete|Request)Mapping\(([^)]*)\)/g)].map(m => m[1]).slice(0, 25)
    out.push(`  ${relative(admin, f)}`)
    out.push(...maps.map(m => `      ${m}`))
  }
}

// 6. what "AIGC" means in the code base
out.push('\n#### "AIGC" occurrences (first 50, all repos)')
let n = 0
for (const root of [web, join(admin, 'ruoyi-modules'), join(mw, 'module-media-workflow-biz/src/main'), join(mw, 'docs'), join(admin, 'docs')]) {
  for (const f of walk(root)) {
    if (!/\.(vue|ts|java|md|sql|xml)$/.test(f)) continue
    const lines = readFileSync(f, 'utf8').split('\n')
    lines.forEach((l, i) => { if (n < 50 && /AIGC|aigc/.test(l)) { n++; out.push(`  ${relative('C:/project2/shorttv-adsputin-manager', f)}:${i + 1}: ${l.trim().slice(0, 140)}`) } })
  }
}

// 7. media-workflow docs headings (what the workflow service does)
out.push('\n#### media-workflow docs / README headings')
for (const f of [join(mw, 'README.md'), ...[...walk(join(mw, 'docs'))].filter(f => f.endsWith('.md')).slice(0, 20)]) {
  try {
    const hs = readFileSync(f, 'utf8').split('\n').filter(l => /^#{1,3} /.test(l)).slice(0, 12)
    out.push(`  == ${relative(mw, f)}`); out.push(...hs.map(h => '     ' + h.trim()))
  } catch { }
}
writeFileSync(new URL('./inspect-lightedit.log', import.meta.url), out.join('\n'))
