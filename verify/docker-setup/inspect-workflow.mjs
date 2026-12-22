// 弄清 "AIGC 工作流" 指的是什么：二创工作台 Tab 配置、media-workflow 的 aivideo 编排、确认入库页、火山导出后端。结果写到 inspect-workflow.log
import { readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join, relative } from 'node:path'

const R = 'C:/project2/shorttv-adsputin-manager'
const web = join(R, 'shorttv-adsputin-manager-web/src')
const mw = join(R, 'media-workflow')
const admin = join(R, 'shorttv-adsputin-manager-admin/ruoyi-modules/ruoyi-putin/src/main/java/org/dromara/putin')
const out = []
const show = (title, file, from = 0, n = 80) => {
  out.push(`\n#### ${title}  (${relative(R, file)})`)
  if (!existsSync(file)) { out.push('  (missing)'); return }
  out.push(...readFileSync(file, 'utf8').split(/\r?\n/).slice(from, from + n).map(l => '  ' + l))
}
function* walk(dir) { let es; try { es = readdirSync(dir, { withFileTypes: true }) } catch { return } for (const e of es) { const p = join(dir, e.name); if (e.isDirectory()) yield* walk(p); else yield p } }

show('derivative-work/config.ts', join(web, 'views/content/deliver/derivative-work/config.ts'), 0, 30)
show('confirm-storage-tab.vue', join(web, 'views/content/deliver/derivative-work/modules/confirm-storage/confirm-storage-tab.vue'), 0, 40)

// what component does confirm-storage reuse?
out.push('\n#### aivideo orchestrator files (media-workflow)')
const orch = join(mw, 'module-media-workflow-biz/src/main/java/cn/iocoder/yudao/module/media/workflow/service/aivideo')
for (const f of walk(orch)) if (/\.java$/.test(f)) {
  const s = readFileSync(f, 'utf8')
  const doc = (s.match(/\/\*\*([\s\S]*?)\*\/\s*(?:@\w+[^\n]*\n\s*)*public\s+(?:class|interface|enum|record)/) || [])[1]
  out.push(`  ${relative(orch, f)}  ${s.split('\n').length} lines  ${doc ? doc.replace(/\s*\*\s?/g, ' ').trim().slice(0, 140) : ''}`)
}

// specs that describe the aivideo workflow
for (const spec of ['ai-video-pre-roll-and-drama-recap', 'material-replication-workflow', 'highlight-material-agent', 'video-clip-merge']) {
  const d = join(mw, '.kiro/specs', spec)
  for (const f of ['requirements.md', 'design.md', 'README.md']) if (existsSync(join(d, f))) { show(`spec ${spec}/${f}`, join(d, f), 0, 45); break }
}

// backend volc export service (how light-edit renders)
out.push('\n#### admin: classes about volc export / recreate export')
for (const f of walk(admin)) {
  if (!/\.java$/.test(f)) continue
  if (/Volc|RecreateExport|HighlightExport/i.test(f)) {
    const s = readFileSync(f, 'utf8')
    out.push(`  ${relative(admin, f)}  ${s.split('\n').length} lines`)
  }
}
const volcSvc = [...walk(admin)].find(f => /HighlightExportVolc.*ServiceImpl\.java$|VolcExport.*Service.*\.java$|VolcEdit.*\.java$/.test(f))
if (volcSvc) show('volc export service head', volcSvc, 0, 70)
writeFileSync(new URL('./inspect-workflow.log', import.meta.url), out.join('\n'))
