// 一次性改名：福州九组 → 福州春风组；叶子帆 → 张之江；账号 / 优化师缩写 yzf → zzj
// 只改下面列出的源码、测试脚本和文档；原项目（extracted）、历史日志和生成物不动。
import { readFileSync, writeFileSync } from 'node:fs'

const ROOT = 'C:/project2/agent/'
const group = [
  'web/prisma/seed-data.ts', 'web/prisma/schema.prisma', 'web/app/pages/login.vue', 'web/scripts/verify-db.ts',
  'web/server/agent/copilot/report-query.ts', 'README.md', 'docs/modules/data/seed-overview.md'
]
const nick = ['web/prisma/seed-data.ts', 'verify/ui-test.mjs']
const code = [
  'web/prisma/seed-data.ts', 'web/prisma/seed.ts', 'web/prisma/schema.prisma', 'web/app/pages/login.vue', 'web/app/pages/copilot/index.vue',
  'web/scripts/real-eval.ts', 'web/scripts/smoke-test.ts', 'web/scripts/verify-db.ts', 'web/server/agent/copilot/report-query.ts',
  'web/server/agent/copilot/tools.ts', 'verify/ui-test.mjs', 'verify/workbench-ui-test.mjs', 'docs/design/lightedit-aivideo.md',
  'docs/design/PROGRESS.md', 'docs/modules/data/seed-overview.md', 'docs/modules/lightedit/seed-data.md', 'README.md'
]
const rules = [
  { files: group, re: /福州九组/g, to: '福州春风组' },
  { files: nick, re: /叶子帆/g, to: '张之江' },
  { files: code, re: /\byzf\b/g, to: 'zzj' }
]
const out = []
const touched = new Map()
for (const r of rules) {
  for (const f of r.files) {
    const p = ROOT + f
    const s = readFileSync(p, 'utf8')
    const n = (s.match(r.re) ?? []).length
    if (!n) { out.push(`没有匹配：${f}  ${r.re}`); continue }
    writeFileSync(p, s.replace(r.re, r.to))
    touched.set(f, (touched.get(f) ?? 0) + n)
    out.push(`${n} 处  ${f}  ${r.re} -> ${r.to}`)
  }
}
out.push('', `改了 ${touched.size} 个文件`)
writeFileSync(ROOT + 'verify/rename-zzj.out', out.join('\n') + '\n')
