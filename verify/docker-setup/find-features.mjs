// 在原项目里找「AIGC 工作流」和「轻加工 / 视频编辑」相关代码，按目录汇总命中数。结果写到 find-features.log
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, dirname, relative } from 'node:path'

const roots = ['C:/project2/shorttv-adsputin-manager', 'C:/project2/content-center', 'C:/project2/agent/extracted']
const skip = /[\\/](node_modules|target|dist|\.git|build|\.idea|\.output|\.nuxt)([\\/]|$)/
const exts = /\.(java|vue|ts|js|tsx|jsx|xml|sql|yml|yaml|md|json)$/i
const patterns = {
  workflow: /aigc.?workflow|workflow.?aigc|AigcWorkflow|aigc_workflow|工作流|workflow/i,
  lightEdit: /light.?edit|lightEdit|轻加工|light_?process|lightProcess|video.?edit|videoEdit|剪辑|clip.?edit|timeline|轨道/i
}

function* walk(dir) {
  let entries
  try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return }
  for (const e of entries) {
    const p = join(dir, e.name)
    if (skip.test(p)) continue
    if (e.isDirectory()) yield* walk(p)
    else if (exts.test(e.name)) yield p
  }
}

const out = []
const hitsByPattern = Object.fromEntries(Object.keys(patterns).map(k => [k, []]))
for (const root of roots) {
  for (const f of walk(root)) {
    let s
    try { if (statSync(f).size > 2_000_000) continue; s = readFileSync(f, 'utf8') } catch { continue }
    for (const [k, re] of Object.entries(patterns)) if (re.test(s) || re.test(f)) hitsByPattern[k].push(f)
  }
}
for (const [k, files] of Object.entries(hitsByPattern)) {
  out.push(`########## ${k}: ${files.length} files`)
  const byDir = new Map()
  for (const f of files) { const d = dirname(f); byDir.set(d, (byDir.get(d) ?? 0) + 1) }
  for (const [d, n] of [...byDir].sort((a, b) => b[1] - a[1]).slice(0, 60)) out.push(`  ${String(n).padStart(3)}  ${d}`)
}
writeFileSync(new URL('./find-features.log', import.meta.url), out.join('\n'))
