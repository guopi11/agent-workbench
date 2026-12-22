/** 轻加工页面探针：打开项目 1 → 轻加工，截图并输出关键 DOM 信息（调试用） */
import { chromium } from 'playwright-core'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const here = path.dirname(fileURLToPath(import.meta.url))
const BASE = process.env.BASE_URL ?? 'http://localhost:3101'
const SHOTS = path.join(here, 'screens-lightedit')
mkdirSync(SHOTS, { recursive: true })
const out = []
const log = s => { out.push(s); writeFileSync(path.join(here, 'lightedit-ui-probe.log'), out.join('\n')) }
const edge = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].find(existsSync)
const browser = await chromium.launch({ executablePath: edge, headless: true })
try {
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 960 }, locale: 'zh-CN' })
  const page = await ctx.newPage()
  page.on('console', m => { if (m.type() === 'error') log(`[console] ${m.text().slice(0, 300)}`) })
  page.on('pageerror', e => log(`[pageerror] ${e.message}`))
  page.on('response', r => { if (r.status() >= 400) log(`[http ${r.status()}] ${r.url()}`) })
  await page.goto(`${BASE}/login`)
  await page.locator('input').nth(0).fill('designer')
  await page.locator('input[type=password]').fill('Agent@123')
  await page.getByRole('button', { name: '登录' }).click()
  await page.waitForURL(u => !u.pathname.startsWith('/login'), { timeout: 20000 })
  log('logged in')
  await page.goto(`${BASE}/recreate/1`)
  await page.waitForSelector('.n-tabs', { timeout: 30000 })
  await page.waitForTimeout(1500)
  await page.screenshot({ path: path.join(SHOTS, 'probe-1-canvas.png') })
  log('tabs: ' + (await page.locator('.n-tabs-tab').allInnerTexts()).join('|'))
  await page.locator('.n-tabs-tab', { hasText: '轻加工' }).first().click()
  await page.waitForSelector('[data-testid=light-editor]', { timeout: 20000 })
  await page.waitForTimeout(3000)
  await page.screenshot({ path: path.join(SHOTS, 'probe-2-editor.png') })
  log('items: ' + (await page.locator('.item').count()))
  log('panel text: ' + (await page.locator('.le .left').innerText()).replace(/\s+/g, ' ').slice(0, 400))
} catch (e) {
  log('ERR ' + (e instanceof Error ? e.stack : e))
} finally {
  await browser.close()
}
