// 依赖扫描：轻加工 / 确认入库 / 导出后端 / AI 视频编排各自引用了哪些文件。结果写到 deps-scan.log
import { readdirSync, readFileSync, existsSync, writeFileSync, statSync } from 'node:fs'
import { join, relative, dirname, resolve } from 'node:path'

const R = 'C:/project2/shorttv-adsputin-manager'
const web = join(R, 'shorttv-adsputin-manager-web/src')
const javaRoot = join(R, 'shorttv-adsputin-manager-admin/ruoyi-modules')
const out = []
function* walk(dir) { let es; try { es = readdirSync(dir, { withFileTypes: true }) } catch { return } for (const e of es) { const p = join(dir, e.name); if (/node_modules|[\\/]target[\\/]|\.git[\\/]/.test(p)) continue; if (e.isDirectory()) yield* walk(p); else yield p } }

// ---------- 前端：从入口出发，递归收集 @/ 与相对路径 import（只收 src 内） ----------
function resolveImport(from, spec) {
  let base
  if (spec.startsWith('@/')) base = join(web, spec.slice(2))
  else if (spec.startsWith('.')) base = resolve(dirname(from), spec)
  else return null
  for (const cand of [base, base + '.ts', base + '.vue', base + '.js', base + '.json', join(base, 'index.ts'), join(base, 'index.vue')]) {
    if (existsSync(cand) && statSync(cand).isFile()) return cand
  }
  return null
}
function collect(entries, stopDirs = []) {
  const seen = new Set()
  const ext = new Map()
  const stack = [...entries]
  while (stack.length) {
    const f = stack.pop()
    if (seen.has(f)) continue
    seen.add(f)
    if (!/\.(ts|vue|js)$/.test(f)) continue
    const s = readFileSync(f, 'utf8')
    for (const m of s.matchAll(/(?:import|export)\s[^'"`]*?from\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|import\s+['"]([^'"]+)['"]/g)) {
      const spec = m[1] ?? m[2] ?? m[3]
      const r = resolveImport(f, spec)
      if (r) { if (!stopDirs.some(d => r.startsWith(d))) stack.push(r); else seen.add(r) }
      else if (!spec.startsWith('.') && !spec.startsWith('@/')) ext.set(spec.split('/').slice(0, spec.startsWith('@') ? 2 : 1).join('/'), (ext.get(spec) ?? 0) + 1)
    }
  }
  return { files: [...seen], ext }
}
const commonStop = [join(web, 'components/common'), join(web, 'store'), join(web, 'locales'), join(web, 'typings'), join(web, 'layouts'), join(web, 'router'), join(web, 'enum'), join(web, 'constants'), join(web, 'hooks/common'), join(web, 'plugins'), join(web, 'theme'), join(web, 'styles')]
const fe = collect([
  join(web, 'views/tool/highlight/light-edit-volc/index.vue'),
  join(web, 'views/tool/highlight/confirm-store/index.vue'),
  join(web, 'views/content/deliver/derivative-work/modules/light-edit/light-edit-tab.vue'),
  join(web, 'views/content/deliver/derivative-work/modules/confirm-storage/confirm-storage-tab.vue')
], commonStop)
out.push(`#### frontend files reachable from light-edit-volc + confirm-store: ${fe.files.length}`)
const byDir = new Map()
let lines = 0
for (const f of fe.files) { const d = relative(web, dirname(f)); const n = existsSync(f) && /\.(ts|vue|js|json)$/.test(f) ? readFileSync(f, 'utf8').split('\n').length : 0; lines += n; byDir.set(d, [(byDir.get(d)?.[0] ?? 0) + 1, (byDir.get(d)?.[1] ?? 0) + n]) }
for (const [d, [c, n]] of [...byDir].sort()) out.push(`  ${String(c).padStart(3)} files ${String(n).padStart(6)} lines  ${d}`)
out.push(`  TOTAL lines ${lines}`)
out.push('  external packages: ' + [...fe.ext.keys()].sort().join(', '))

// ---------- 前端：AI 视频编排（B）在 manager 前端的入口 ----------
out.push('\n#### frontend: files referencing ai-video / preroll text / storyboard / narration / subtitle erase')
for (const f of walk(web)) {
  if (!/\.(ts|vue)$/.test(f)) continue
  const s = readFileSync(f, 'utf8')
  if (/ai-video|aiVideo|AiVideo|storyboard|Storyboard|narration|Narration|subtitle-erase|subtitleErase|preRollText|PreRollText/.test(s)) out.push(`  ${relative(web, f)}  ${s.split('\n').length} lines`)
}

// ---------- 后端：导出、确认入库、字幕识别、人声分离、字体、BGM、mw 转发 ----------
const javaFiles = [...walk(javaRoot)].filter(f => f.endsWith('.java') && !/[\\/]test[\\/]/.test(f))
const byName = new Map(javaFiles.map(f => [f.split(/[\\/]/).pop().replace('.java', ''), f]))
function javaDeps(entryNames, depth = 2) {
  const seen = new Set()
  let frontier = entryNames.map(n => byName.get(n)).filter(Boolean)
  for (let d = 0; d <= depth && frontier.length; d++) {
    const next = []
    for (const f of frontier) {
      if (seen.has(f)) continue
      seen.add(f)
      const s = readFileSync(f, 'utf8')
      for (const m of s.matchAll(/import\s+org\.dromara\.(putin|adcreative|common\.putin)[\w.]*\.(\w+);/g)) { const g = byName.get(m[2]); if (g && !seen.has(g)) next.push(g) }
      // same-package references (no import): pick capitalised identifiers that exist in the same dir
      const dir = dirname(f)
      for (const m of s.matchAll(/\b([A-Z]\w{3,})\b/g)) { const g = byName.get(m[1]); if (g && dirname(g) === dir && !seen.has(g)) next.push(g) }
    }
    frontier = next
  }
  return [...seen]
}
const be = javaDeps(['HighlightExportController', 'HighlightExportServiceImpl', 'RecreateExportController', 'SubtitleRecognizeController', 'SeparationTaskController', 'HighlightFontTemplateController', 'HighlightFontFavoriteController', 'HighlightMediaWorkflowForwardController', 'BgmLibraryController', 'HighlightTrackEventController'], 2)
out.push(`\n#### backend java reachable (depth 2): ${be.length}`)
const beDir = new Map()
for (const f of be) { const d = relative(javaRoot, dirname(f)); beDir.set(d, (beDir.get(d) ?? 0) + 1) }
for (const [d, c] of [...beDir].sort()) out.push(`  ${String(c).padStart(3)}  ${d}`)

// controllers whose mapping matches the URLs used by the editor
out.push('\n#### URLs called by the reachable frontend files')
const urls = new Set()
for (const f of fe.files) { if (!/\.(ts|vue)$/.test(f)) continue; for (const m of readFileSync(f, 'utf8').matchAll(/url:\s*[`'"]([^`'"]+)[`'"]/g)) urls.add(m[1]) }
out.push(...[...urls].sort().map(u => '  ' + u))

// putin ai prerolljob / seedance / portrait (manager side of B)
out.push('\n#### putin ai sub packages (manager side of B)')
for (const sub of ['prerolljob', 'seedance', 'portrait']) {
  const d = join(javaRoot, 'ruoyi-putin/src/main/java/org/dromara/putin/ai')
  const hits = javaFiles.filter(f => f.includes(join('ai', sub)) || f.replace(/\\/g, '/').includes(`/ai/${sub}/`) || f.replace(/\\/g, '/').includes(`/ai/support/${sub}/`))
  out.push(`  ${sub}: ${hits.length} files  ${[...new Set(hits.map(h => relative(javaRoot, dirname(h))))].join(' | ')}`)
}
writeFileSync(new URL('./deps-scan.log', import.meta.url), out.join('\n'))
