/**
 * 第 1 步（补充）：抽离「轻加工 + 确认入库」和「AI 视频编排（前贴三级链路 / 解说 / 字幕擦除）」的前后端代码。
 * 只复制，不修改、不删除原项目。可重复执行（覆盖目标目录）。
 * 用法：node scripts/extract-legacy-2.mjs
 */
import { cpSync, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, relative } from 'node:path'

const R = 'C:/project2/shorttv-adsputin-manager'
const web = join(R, 'shorttv-adsputin-manager-web/src')
const putin = join(R, 'shorttv-adsputin-manager-admin/ruoyi-modules/ruoyi-putin/src/main/java/org/dromara/putin')
const putinRes = join(R, 'shorttv-adsputin-manager-admin/ruoyi-modules/ruoyi-putin/src/main/resources')
const adminSql = join(R, 'shorttv-adsputin-manager-admin/docs/sql')
const mwBiz = join(R, 'media-workflow/module-media-workflow-biz/src/main')
const mwJava = join(mwBiz, 'java/cn/iocoder/yudao/module/media/workflow')
const DEST = 'C:/project2/agent/extracted'
const missing = []
const copied = []

function copyDir(src, dst) {
  if (!existsSync(src)) { missing.push(src); return }
  mkdirSync(dirname(dst), { recursive: true })
  cpSync(src, dst, { recursive: true, force: true, filter: s => !/[\\/](node_modules|target|\.git)([\\/]|$)/.test(s) })
  copied.push(dst)
}
function copyFile(src, dst) {
  if (!existsSync(src)) { missing.push(src); return }
  mkdirSync(dirname(dst), { recursive: true })
  cpSync(src, dst, { force: true })
  copied.push(dst)
}
/** 按文件名正则复制某个目录树里的文件，保留相对路径 */
function copyMatching(srcRoot, dstRoot, re) {
  if (!existsSync(srcRoot)) { missing.push(srcRoot); return }
  const walk = d => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name)
      if (e.isDirectory()) { if (!/^(test|target|node_modules)$/.test(e.name)) walk(p) }
      else if (re.test(e.name)) copyFile(p, join(dstRoot, relative(srcRoot, p)))
    }
  }
  walk(srcRoot)
}

// =============== 轻加工 + 确认入库（lightedit） ===============
const LE = join(DEST, 'lightedit')
copyDir(join(web, 'views/tool/highlight/light-edit-volc'), join(LE, 'frontend/views/tool/highlight/light-edit-volc'))
copyDir(join(web, 'views/tool/highlight/confirm-store'), join(LE, 'frontend/views/tool/highlight/confirm-store'))
copyDir(join(web, 'views/tool/highlight/modules'), join(LE, 'frontend/views/tool/highlight/modules'))
copyDir(join(web, 'views/tool/highlight/shared'), join(LE, 'frontend/views/tool/highlight/shared'))
for (const f of ['service/api/tool/highlight.ts', 'service/api/tool/highlight-track.ts',
  'service/api/content/deliver/bgmLibrary.ts', 'service/api/content/report/materialLibrary.ts',
  'utils/highlight-tracker.ts', 'utils/video-proxy.ts']) copyFile(join(web, f), join(LE, 'frontend', f))
// 后端：导出 / 确认入库 / BGM / 字体模板与收藏 / 字幕识别 / 人声分离
copyMatching(putin, join(LE, 'backend/putin'), /^(HighlightExport|RecreateExport|Bgm|Separation|SubtitleRecogn|HighlightFont|FontTemplate|FontFavorite)\w*\.java$/)
copyMatching(putinRes, join(LE, 'backend/resources'), /(HighlightExport|Bgm|Separation|Subtitle|Font)\w*\.xml$/i)
copyMatching(adminSql, join(LE, 'sql'), /(highlight_export|bgm|separation|subtitle|font|recreate_export)/i)
// media-workflow 侧：BGM / 人声分离 / 字幕识别
copyMatching(mwJava, join(LE, 'backend/media-workflow'), /^(Bgm|Separation|SubtitleRecogn)\w*\.java$/)

// =============== AI 视频编排（aivideo） ===============
const AV = join(DEST, 'aivideo')
copyDir(join(web, 'views/content/deliver/material-recreation'), join(AV, 'frontend/views/content/deliver/material-recreation'))
copyDir(join(web, 'views/content/deliver/patch-library'), join(AV, 'frontend/views/content/deliver/patch-library'))
copyDir(join(web, 'service/api/content/deliver/ai-video'), join(AV, 'frontend/service/api/content/deliver/ai-video'))
copyFile(join(web, 'service/api/content/deliver/patchLibrary.ts'), join(AV, 'frontend/service/api/content/deliver/patchLibrary.ts'))
// manager 后端：/campaign/ai-video 转发层、前贴任务、Seedance、虚拟人像、前贴库
copyDir(join(putin, 'aivideo'), join(AV, 'backend/putin/aivideo'))
copyDir(join(putin, 'ai/prerolljob'), join(AV, 'backend/putin/ai/prerolljob'))
copyDir(join(putin, 'ai/support/seedance'), join(AV, 'backend/putin/ai/support/seedance'))
copyDir(join(putin, 'ai/support/portrait'), join(AV, 'backend/putin/ai/support/portrait'))
copyFile(join(putin, 'ai/controller/AiPrerollController.java'), join(AV, 'backend/putin/ai/controller/AiPrerollController.java'))
copyMatching(putin, join(AV, 'backend/putin'), /^(MaterialPreroll)\w*\.java$/)
// media-workflow：aivideo 服务、控制器、数据对象、配置、提示词、建表
copyDir(join(mwJava, 'service/aivideo'), join(AV, 'backend/media-workflow/service/aivideo'))
copyDir(join(mwJava, 'controller/admin/aivideo'), join(AV, 'backend/media-workflow/controller/admin/aivideo'))
copyDir(join(mwJava, 'dal/dataobject/aivideo'), join(AV, 'backend/media-workflow/dal/dataobject/aivideo'))
copyDir(join(mwJava, 'dal/mysql/aivideo'), join(AV, 'backend/media-workflow/dal/mysql/aivideo'))
copyMatching(join(mwJava, 'framework/config'), join(AV, 'backend/media-workflow/framework/config'), /^AiVideo\w*\.java$/)
copyMatching(join(mwBiz, 'resources'), join(AV, 'backend/media-workflow/resources'), /(ai[-_]?video|pre[-_]?roll|storyboard|seedance|narration)/i)
copyDir(join(R, 'media-workflow/.kiro/specs/ai-video-pre-roll-and-drama-recap'), join(AV, 'specs/ai-video-pre-roll-and-drama-recap'))
copyMatching(join(R, 'media-workflow/docs/api'), join(AV, 'docs'), /^ai-video/)

// =============== 汇总 ===============
const count = d => { let n = 0; const w = p => { for (const e of readdirSync(p, { withFileTypes: true })) e.isDirectory() ? w(join(p, e.name)) : n++ }; if (existsSync(d)) w(d); return n }
const summary = [
  `extract-legacy-2 ${new Date().toISOString()}`,
  `lightedit files: ${count(LE)}`,
  `aivideo files: ${count(AV)}`,
  '', 'missing (not copied):', ...missing.map(m => '  ' + m)
]
writeFileSync(join(DEST, '_summary-2.txt'), summary.join('\n'))
console.log(summary.join('\n'))
