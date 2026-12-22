#!/usr/bin/env node
/**
 * 模块文档索引与校验。文档放在 agent/docs/modules/，每篇开头有一段元数据（见 docs/modules/README.md）。
 *
 *   node scripts/docs-index.mjs                 生成 INDEX.md / LOOKUP.md / COVERAGE.md
 *   node scripts/docs-index.mjs --check         只校验，有错误（死路径、未知数据表、未知接口等）时退出码 1
 *   node scripts/docs-index.mjs --check --strict  还要求：所有源码文件、接口、页面都被文档覆盖，且没有过期告警
 *   node scripts/docs-index.mjs --find 转场     按关键词检索文档（标题、摘要、关键词、文件、接口、路由、数据表、正文）
 *
 * 不依赖任何 npm 包。
 */
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const AGENT = fileURLToPath(new URL('../../', import.meta.url)).replace(/\\/g, '/').replace(/\/$/, '')
const WEB = `${AGENT}/web`
const DOCS = `${AGENT}/docs/modules`
const args = process.argv.slice(2)
const flag = f => args.includes(f)
const posix = p => p.replace(/\\/g, '/')

// ------------------------------------------------------------------ 元数据解析（YAML 子集：标量、[a, b]、- 列表）
const unq = s => s.trim().replace(/^(['"])(.*)\1$/, '$2')
function splitList(s) {
  const out = []
  let cur = ''
  let q = ''
  for (const ch of s) {
    if (q) { cur += ch; if (ch === q) q = '' } else if (ch === '"' || ch === "'") { q = ch; cur += ch } else if (ch === ',') { out.push(cur); cur = '' } else cur += ch
  }
  if (cur.trim()) out.push(cur)
  return out.map(unq).filter(Boolean)
}
function parseFrontMatter(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/)
  if (!m) return null
  const meta = {}
  let key = null
  for (const raw of m[1].split(/\r?\n/)) {
    if (!raw.trim() || raw.trim().startsWith('#')) continue
    const li = raw.match(/^\s+-\s+(.*)$/)
    if (li && key) { if (!Array.isArray(meta[key])) meta[key] = []; meta[key].push(unq(li[1])); continue }
    const kv = raw.match(/^([A-Za-z_][\w-]*):\s*(.*)$/)
    if (!kv) continue
    key = kv[1]
    const v = kv[2].trim()
    if (v === '') meta[key] = []
    else if (v.startsWith('[')) meta[key] = splitList(v.slice(1, v.lastIndexOf(']')))
    else meta[key] = unq(v)
  }
  return { meta, body: text.slice(m[0].length) }
}
const list = v => (Array.isArray(v) ? v : v ? [v] : [])
const str = v => (Array.isArray(v) ? '' : v ?? '')

// ------------------------------------------------------------------ 收集文档
function* walk(dir, skip = /^(node_modules|\.nuxt|\.output|\.data|generated|\.git)$/) {
  let es
  try { es = readdirSync(dir, { withFileTypes: true }) } catch { return }
  for (const e of es) {
    const p = join(dir, e.name)
    if (e.isDirectory()) { if (!skip.test(e.name)) yield* walk(p, skip) } else yield posix(p)
  }
}
const GENERATED = new Set(['INDEX.md', 'LOOKUP.md', 'COVERAGE.md', 'README.md'])
const docs = []
const errors = []
const warnings = []
for (const f of walk(DOCS)) {
  const name = f.split('/').pop()
  if (!f.endsWith('.md') || GENERATED.has(name) || name.startsWith('_') || f.includes('/_templates/')) continue
  const rel = posix(relative(DOCS, f))
  const fm = parseFrontMatter(readFileSync(f, 'utf8'))
  if (!fm) { errors.push(`${rel}: 缺少文档开头的元数据（--- 包裹）`); continue }
  const m = fm.meta
  const doc = {
    rel, path: f, body: fm.body, title: str(m.title), type: str(m.type), summary: str(m.summary), owner: str(m.owner), updated: str(m.updated),
    files: list(m.files).map(x => posix(x).replace(/^web\//, '')), routes: list(m.routes), apis: list(m.apis), tables: list(m.tables),
    keywords: list(m.keywords), env: list(m.env), related: list(m.related)
  }
  for (const k of ['title', 'type', 'summary', 'updated']) if (!doc[k]) errors.push(`${rel}: 元数据缺少 ${k}`)
  if (doc.type && !['page', 'component', 'module', 'api', 'worker', 'util', 'overview'].includes(doc.type)) errors.push(`${rel}: type 必须是 page/component/module/api/worker/util/overview 之一，当前是 ${doc.type}`)
  if (doc.type !== 'overview' && !doc.files.length) errors.push(`${rel}: files 不能为空`)
  if (doc.updated && !/^\d{4}-\d{2}-\d{2}$/.test(doc.updated)) errors.push(`${rel}: updated 必须是 YYYY-MM-DD`)
  docs.push(doc)
}

// ------------------------------------------------------------------ 收集源码、接口、页面、数据表
const SRC_ROOTS = ['app', 'server', 'shared']
const srcFiles = []
for (const r of SRC_ROOTS) for (const f of walk(`${WEB}/${r}`)) {
  if (!/\.(vue|ts|mjs)$/.test(f) || /\.test\.ts$/.test(f) || f.includes('/__fixtures__/')) continue
  srcFiles.push(posix(relative(WEB, f)))
}
for (const f of walk(`${WEB}/prisma`, /^(migrations|node_modules)$/)) {
  const rel = posix(relative(WEB, f))
  if (/\.(ts|prisma)$/.test(rel)) srcFiles.push(rel)
}

const normParam = r => r.replace(/:[A-Za-z_]\w*\*?/g, ':').replace(/\/+$/, '') || '/'
function apiRoutes() {
  const out = new Map()
  for (const f of walk(`${WEB}/server/api`)) {
    const m = posix(relative(`${WEB}/server/api`, f)).match(/^(.*?)(?:\.(get|post|put|delete|patch))?\.ts$/)
    if (!m) continue
    let p = m[1].replace(/\/index$/, '').replace(/^index$/, '').replace(/\[\.\.\.(\w+)\]/g, '*').replace(/\[(\w+)\]/g, ':$1')
    out.set(`${(m[2] ?? 'ANY').toUpperCase()} ${normParam(`/api/${p}`)}`, posix(relative(WEB, f)))
  }
  for (const f of walk(`${WEB}/server/routes`)) {
    const m = posix(relative(`${WEB}/server/routes`, f)).match(/^(.*?)(?:\.(get|post|put|delete|patch))?\.ts$/)
    if (!m) continue
    const p = m[1].replace(/\/index$/, '').replace(/\[\.\.\.(\w+)\]/g, '*').replace(/\[(\w+)\]/g, ':$1')
    out.set(`${(m[2] ?? 'ANY').toUpperCase()} ${normParam(`/${p}`)}`, posix(relative(WEB, f)))
  }
  return out
}
function pageRoutes() {
  const out = new Map()
  for (const f of walk(`${WEB}/app/pages`)) {
    if (!f.endsWith('.vue')) continue
    const p = posix(relative(`${WEB}/app/pages`, f)).replace(/\.vue$/, '').replace(/\/index$/, '').replace(/^index$/, '').replace(/\[\.\.\.(\w+)\]/g, '*').replace(/\[(\w+)\]/g, ':$1')
    out.set(normParam(`/${p}`), posix(relative(WEB, f)))
  }
  return out
}
const API = apiRoutes()
const PAGES = pageRoutes()
const schema = existsSync(`${WEB}/prisma/schema.prisma`) ? readFileSync(`${WEB}/prisma/schema.prisma`, 'utf8') : ''
const MODELS = new Set([...schema.matchAll(/^model (\w+) \{/gm)].map(m => m[1]))

// ------------------------------------------------------------------ 校验与覆盖
const globRe = g => new RegExp(`^${g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\u0000/g, '.*')}$`)
function matcher(entry) {
  if (entry.endsWith('/') || entry.endsWith('/**')) { const pre = entry.replace(/\*\*$/, ''); return f => f.startsWith(pre) }
  if (entry.includes('*')) { const re = globRe(entry); return f => re.test(f) }
  return f => f === entry
}
const covered = new Set()
const allKnown = new Set([...srcFiles, ...walkExtra()])
function walkExtra() {
  // 允许文档引用 scripts/、verify/、docker 等仓库内非 app/server/shared 的文件
  const extra = []
  for (const r of ['scripts', 'docs']) for (const f of walk(`${WEB}/${r}`)) extra.push(posix(relative(WEB, f)))
  for (const f of ['Dockerfile', 'nuxt.config.ts', 'package.json', 'prisma.config.ts', 'docker-entrypoint.sh']) if (existsSync(`${WEB}/${f}`)) extra.push(f)
  return extra
}
const docApis = new Set()
const docRoutes = new Set()
for (const d of docs) {
  for (const entry of d.files) {
    const mt = matcher(entry)
    const hits = [...allKnown].filter(mt)
    if (!hits.length) errors.push(`${d.rel}: files 里的路径不存在：${entry}`)
    for (const h of hits) covered.add(h)
  }
  for (const t of d.tables) if (!MODELS.has(t)) errors.push(`${d.rel}: 数据表 ${t} 不在 prisma/schema.prisma 里`)
  for (const a of d.apis) {
    const m = a.match(/^(GET|POST|PUT|DELETE|PATCH|ANY)\s+(\/\S*)$/i)
    if (!m) { errors.push(`${d.rel}: apis 格式应为「METHOD /api/路径」，当前：${a}`); continue }
    const key = `${m[1].toUpperCase()} ${normParam(m[2])}`
    docApis.add(key)
    if (!API.has(key) && !API.has(`ANY ${normParam(m[2])}`)) errors.push(`${d.rel}: 接口不存在：${a}`)
  }
  for (const r of d.routes) {
    docRoutes.add(normParam(r))
    if (!PAGES.has(normParam(r))) errors.push(`${d.rel}: 页面路由不存在：${r}（对应 app/pages 下的文件）`)
  }
  // 过期告警：文档声明的文件在 updated 之后又被改过
  if (d.updated) {
    const limit = new Date(`${d.updated}T23:59:59`).getTime()
    const newer = d.files.flatMap(e => [...allKnown].filter(matcher(e))).filter(f => existsSync(`${WEB}/${f}`) && statSync(`${WEB}/${f}`).mtimeMs > limit)
    if (newer.length) warnings.push(`${d.rel}: 可能过期（updated ${d.updated}），之后修改过 ${newer.length} 个文件，例如 ${newer.slice(0, 2).join('、')}`)
  }
}
const uncovered = srcFiles.filter(f => !covered.has(f))
const undocApis = [...API.keys()].filter(k => !docApis.has(k) && !docApis.has(k.replace(/^\w+/, 'ANY')))
const undocPages = [...PAGES.keys()].filter(k => !docRoutes.has(k))
const undocTables = [...MODELS].filter(t => !docs.some(d => d.tables.includes(t)))

// ------------------------------------------------------------------ 检索
if (flag('--find')) {
  const kw = (args[args.indexOf('--find') + 1] ?? '').toLowerCase()
  if (!kw) { console.log('用法：node scripts/docs-index.mjs --find <关键词>'); process.exit(2) }
  const scored = docs.map(d => {
    let s = 0
    const hits = []
    const test = (label, text, w) => { if (String(text).toLowerCase().includes(kw)) { s += w; hits.push(label) } }
    test('标题', d.title, 5); test('关键词', d.keywords.join(' '), 5); test('摘要', d.summary, 3)
    test('文件', d.files.join(' '), 3); test('接口', d.apis.join(' '), 3); test('路由', d.routes.join(' '), 3); test('数据表', d.tables.join(' '), 3)
    const line = d.body.split(/\r?\n/).find(l => l.toLowerCase().includes(kw))
    if (line) { s += 1; hits.push('正文') }
    return { d, s, hits, line }
  }).filter(x => x.s > 0).sort((a, b) => b.s - a.s).slice(0, 10)
  if (!scored.length) console.log(`没有找到与「${kw}」相关的文档`)
  for (const x of scored) console.log(`${x.d.rel}  [${x.d.type}] ${x.d.title}\n    命中：${x.hits.join('、')}${x.line ? `\n    正文：${x.line.trim().slice(0, 100)}` : ''}`)
  process.exit(0)
}

// ------------------------------------------------------------------ 生成
const link = d => `[${d.title}](${d.rel})`
const TYPE_NAME = { page: '页面', component: '组件', module: '模块', api: '接口', worker: '后台任务', util: '工具', overview: '总览' }
const stamp = `> 自动生成于 ${new Date().toISOString().slice(0, 16).replace('T', ' ')}，由 \`web/scripts/docs-index.mjs\` 产出，请勿手改。\n`

function genIndex() {
  const byArea = new Map()
  for (const d of docs) { const a = d.rel.includes('/') ? d.rel.split('/')[0] : '(根)'; if (!byArea.has(a)) byArea.set(a, []); byArea.get(a).push(d) }
  const L = ['# 模块文档索引', '', stamp, `共 ${docs.length} 篇。查找方式见 [README](README.md)；按文件、接口、数据表反查见 [LOOKUP](LOOKUP.md)；覆盖情况见 [COVERAGE](COVERAGE.md)。`, '']
  for (const [area, ds] of [...byArea].sort()) {
    L.push(`## ${area}`, '', '| 文档 | 类型 | 摘要 | 页面路由 | 文件数 |', '|---|---|---|---|---|')
    for (const d of ds.sort((a, b) => a.title.localeCompare(b.title, 'zh'))) L.push(`| ${link(d)} | ${TYPE_NAME[d.type] ?? d.type} | ${d.summary.replace(/\|/g, '/')} | ${d.routes.map(r => `\`${r}\``).join(' ')} | ${d.files.length} |`)
    L.push('')
  }
  return L.join('\n')
}
function genLookup() {
  const sect = (title, rows) => [`## ${title}`, '', ...rows.sort((a, b) => a.k.localeCompare(b.k)).map(r => `- \`${r.k}\` → ${r.v}`), '']
  const rowsFiles = []
  for (const f of [...covered].sort()) for (const d of docs) if (d.files.some(e => matcher(e)(f))) rowsFiles.push({ k: f, v: link(d) })
  const rowsApi = []; const rowsRoute = []; const rowsTable = []; const rowsKw = []; const rowsEnv = []
  for (const d of docs) {
    for (const a of d.apis) rowsApi.push({ k: a, v: link(d) })
    for (const r of d.routes) rowsRoute.push({ k: r, v: link(d) })
    for (const t of d.tables) rowsTable.push({ k: t, v: link(d) })
    for (const k of d.keywords) rowsKw.push({ k, v: link(d) })
    for (const e of d.env) rowsEnv.push({ k: e, v: link(d) })
  }
  return ['# 反查表', '', stamp, '每行一条，可直接用编辑器或 `grep` 搜索。', '',
    ...sect('按页面路由', rowsRoute), ...sect('按接口', rowsApi), ...sect('按数据表', rowsTable), ...sect('按环境变量', rowsEnv), ...sect('按关键词', rowsKw), ...sect('按源码文件', rowsFiles)].join('\n')
}
function genCoverage() {
  const pct = srcFiles.length ? Math.round(((srcFiles.length - uncovered.length) / srcFiles.length) * 100) : 100
  const grp = new Map()
  for (const f of uncovered) { const d = f.split('/').slice(0, 3).join('/'); grp.set(d, [...(grp.get(d) ?? []), f]) }
  const L = ['# 文档覆盖情况', '', stamp,
    `- 源码文件 ${srcFiles.length} 个，已被文档引用 ${srcFiles.length - uncovered.length} 个，覆盖率 **${pct}%**`,
    `- 接口 ${API.size} 个，已文档化 ${API.size - undocApis.length} 个；页面 ${PAGES.size} 个，已文档化 ${PAGES.size - undocPages.length} 个；数据表 ${MODELS.size} 个，已文档化 ${MODELS.size - undocTables.length} 个`,
    `- 校验错误 ${errors.length} 个，过期告警 ${warnings.length} 个`, '']
  if (errors.length) L.push('## 校验错误', '', ...errors.map(e => `- ${e}`), '')
  if (warnings.length) L.push('## 可能过期', '', ...warnings.map(e => `- ${e}`), '')
  if (undocPages.length) L.push('## 没有文档的页面', '', ...undocPages.sort().map(p => `- \`${p}\`  ${PAGES.get(p)}`), '')
  if (undocApis.length) L.push('## 没有文档的接口', '', ...undocApis.sort().map(a => `- \`${a}\`  ${API.get(a)}`), '')
  if (undocTables.length) L.push('## 没有文档的数据表', '', ...undocTables.sort().map(t => `- \`${t}\``), '')
  if (uncovered.length) { L.push('## 没有被任何文档引用的源码文件', ''); for (const [d, fs] of [...grp].sort()) L.push(`- **${d}**（${fs.length}）：${fs.map(f => f.split('/').pop()).join('、')}`); L.push('') }
  return L.join('\n')
}

if (!flag('--check')) {
  writeFileSync(`${DOCS}/INDEX.md`, genIndex())
  writeFileSync(`${DOCS}/LOOKUP.md`, genLookup())
  writeFileSync(`${DOCS}/COVERAGE.md`, genCoverage())
}
const pct = srcFiles.length ? Math.round(((srcFiles.length - uncovered.length) / srcFiles.length) * 100) : 100
console.log(`文档 ${docs.length} 篇 | 源码覆盖 ${pct}%（未覆盖 ${uncovered.length}）| 无文档接口 ${undocApis.length} | 无文档页面 ${undocPages.length} | 无文档数据表 ${undocTables.length} | 错误 ${errors.length} | 过期告警 ${warnings.length}`)
for (const e of errors.slice(0, 30)) console.log(`  错误 ${e}`)
if (errors.length > 30) console.log(`  …另有 ${errors.length - 30} 个错误，见 COVERAGE.md`)
const strictFail = flag('--strict') && (uncovered.length || undocApis.length || undocPages.length || warnings.length)
process.exit(errors.length || strictFail ? 1 : 0)
