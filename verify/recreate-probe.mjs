/**
 * 二创工作台新界面探针：登录 → 任务列表（含筛选展开、卡片菜单）→ 画布（工具栏、选择条、助手收起）→ 轻加工 / 确认入库页签。
 * 只截图和收集控制台报错，不做断言；结果写 verify/recreate-probe.log，截图到 verify/screens-ui/。
 * 用法：node verify/recreate-probe.mjs [用户名]   （BASE_URL 默认 http://localhost:3101）
 */
import { chromium } from 'playwright-core'
import { existsSync, mkdirSync, writeFileSync, appendFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const here = path.dirname(fileURLToPath(import.meta.url))
const BASE = process.env.BASE_URL ?? 'http://localhost:3101'
const USER = process.argv[2] ?? 'designer'
const SHOTS = path.join(here, 'screens-ui')
const LOG = path.join(here, 'recreate-probe.log')
mkdirSync(SHOTS, { recursive: true })
writeFileSync(LOG, `开始 ${new Date().toISOString()} ${BASE} ${USER}\n`)
const log = s => appendFileSync(LOG, s + '\n')
const edge = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].find(existsSync)
const browser = await chromium.launch({ executablePath: edge, headless: true })
const ctx = await browser.newContext({ viewport: { width: 1600, height: 960 }, locale: 'zh-CN' })
const page = await ctx.newPage()
const errors = []
page.on('console', m => { if (m.type() === 'error') errors.push(`[console] ${m.text().slice(0, 300)}`) })
page.on('pageerror', e => errors.push(`[pageerror] ${e.message}`))
page.on('response', r => { if (r.status() >= 400 && !r.url().includes('favicon')) errors.push(`[http ${r.status()}] ${r.url()}`) })
let n = 0
const snap = async name => { await page.screenshot({ path: path.join(SHOTS, `${String(++n).padStart(2, '0')}-${name}.png`) }); log(`截图 ${name}`) }
const T = id => `[data-testid=${id}]`

try {
  await page.goto(`${BASE}/login`)
  await page.locator('input').nth(0).fill(USER)
  await page.locator('input[type=password]').fill('Agent@123')
  await page.getByRole('button', { name: '登录' }).click()
  await page.waitForURL(u => !u.pathname.startsWith('/login'), { timeout: 20000 })

  await page.goto(`${BASE}/recreate`)
  await page.locator(T('project-card')).first().waitFor({ timeout: 30000 })
  await page.waitForTimeout(800)
  log(`卡片数 ${await page.locator(T('project-card')).count()}；摘要：${await page.locator(T('filter-summary')).innerText()}`)
  await snap('list')

  await page.locator(T('filter-toggle')).click()
  await page.waitForTimeout(300)
  await snap('list-filter-open')
  await page.locator(T('filter-toggle')).click()

  await page.locator(T('project-card')).first().hover()
  await page.locator(T('project-menu')).first().click()
  await page.waitForTimeout(300)
  await snap('list-card-menu')
  await page.keyboard.press('Escape')

  await page.locator(T('project-card')).first().click()
  await page.locator('.vue-flow__node').first().waitFor({ timeout: 30000 })
  await page.waitForTimeout(1500)
  log(`URL ${page.url()}；节点 ${await page.locator('.vue-flow__node').count()}`)
  await snap('canvas')

  await page.locator(T('side-toolbar')).hover()
  await page.waitForTimeout(400)
  await snap('canvas-side-hover')

  await page.locator('.vue-flow__node .node.material').first().click({ position: { x: 20, y: 12 } })
  await page.waitForTimeout(400)
  await snap('canvas-selected')

  await page.locator(T('assistant-collapse')).click()
  await page.waitForTimeout(500)
  await snap('canvas-dock-collapsed')
  await page.locator(T('assistant-open')).click()

  const draft = page.locator('.node.draft').first()
  if (await draft.count()) {
    await draft.getByRole('button', { name: '生成' }).click()
    await page.waitForTimeout(800)
    await snap('composer')
    await page.keyboard.press('Escape')
  }

  await page.locator(T('tab-edit')).click().catch(() => log('轻加工页签不可点'))
  await page.waitForTimeout(2500)
  await snap('edit')
  await page.locator(T('tab-confirm')).click().catch(() => log('确认入库页签不可点'))
  await page.waitForTimeout(1500)
  await snap('confirm')
  await page.locator(T('tab-list')).click()
  await page.waitForTimeout(1000)
  await snap('list-again')
} catch (e) {
  log(`异常：${e.message.split('\n').slice(0, 4).join(' | ')}`)
  await snap('error').catch(() => {})
}
log(`\n报错 ${errors.length}\n${errors.slice(0, 15).join('\n')}`)
log('PROBE_DONE')
await browser.close()
