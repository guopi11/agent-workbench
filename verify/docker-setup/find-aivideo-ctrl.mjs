// 找 manager 后端里处理 /campaign/ai-video、/campaign/material/preroll、bgm 的控制器，以及 media-workflow 的 aivideo 控制器。结果写到 find-aivideo-ctrl.log
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
const R = 'C:/project2/shorttv-adsputin-manager'
const out = []
function* walk(dir) { let es; try { es = readdirSync(dir, { withFileTypes: true }) } catch { return } for (const e of es) { const p = join(dir, e.name); if (/node_modules|[\\/]target[\\/]|\.git[\\/]|[\\/]test[\\/]/.test(p)) continue; if (e.isDirectory()) yield* walk(p); else yield p } }
for (const root of [join(R, 'shorttv-adsputin-manager-admin'), join(R, 'media-workflow')]) {
  for (const f of walk(root)) {
    if (!f.endsWith('Controller.java')) continue
    const s = readFileSync(f, 'utf8')
    const base = (s.match(/@RequestMapping\(\s*(?:value\s*=\s*)?"([^"]+)"/) || [])[1] ?? ''
    if (/ai-video|aivideo|ai_video|preroll|bgm|separation|subtitle|fontTemplate|fontFavorite|recreate\/export|highlight\/export/i.test(base + f)) {
      out.push(`${relative(R, f)}  base=${base}  ${s.split('\n').length} lines`)
    }
  }
}
writeFileSync(new URL('./find-aivideo-ctrl.log', import.meta.url), out.join('\n'))
