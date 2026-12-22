/** 画布选中探针：点结果节点后看 .selected 和「导出到轻加工」按钮状态（调试用） */
import { chromium } from 'playwright-core'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const here = path.dirname(fileURLToPath(import.meta.url))
const BASE = process.env.BASE_URL ?? 'http://localhost:3101'
const out = []
const log = s => { out.push(s); writeFileSync(path.join(here, 'canvas-select-probe.log'), out.join('\n')) }
const edge = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].find(existsSync)
const browser = await chromium.launch({ executablePath: edge, headless: true })
try {
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 960 }, locale: 'zh-CN' })
  const page = await ctx.newPage()
  page.on('pageerror', e => log(`[pageerror] ${e.message}`))
  await page.goto(`${BASE}/login`)
  await page.locator('input').nth(0).fill('designer')
  await page.locator('input[type=password]').fill('Agent@123')
  await page.getByRole('button', { name: '登录' }).click()
  await page.waitForURL(u => !u.pathname.startsWith('/login'), { timeout: 20000 })
  await page.goto(`${BASE}/recreate/1`)
  await page.waitForSelector('.vue-flow__node', { timeout: 30000 })
  await page.waitForTimeout(2000)
  const nodes = page.locator('.vue-flow__node').filter({ has: page.locator('[data-testid=result-video-badge]') })
  log('video nodes: ' + (await nodes.count()))
  for (let i = 0; i < (await nodes.count()); i++) {
    const n = nodes.nth(i)
    log(`#${i} id=${await n.getAttribute('data-id')} class=${await n.getAttribute('class')} status=${await n.locator('.status').count()}`)
  }
  const target = nodes.first()
  await target.click({ position: { x: 20, y: 20 } })
  await page.waitForTimeout(800)
  log('after click: selected=' + (await page.locator('.vue-flow__node.selected').count()))
  log('btn disabled=' + (await page.locator('[data-testid=export-to-edit]').isDisabled()))
  log('btn text=' + (await page.locator('[data-testid=export-to-edit]').innerText()))
  const sel2 = page.locator('.vue-flow__node').filter({ has: page.locator('[data-testid=result-video-badge]') }).nth(1)
  await sel2.click({ position: { x: 60, y: 60 } })
  await page.waitForTimeout(800)
  log('after click 2: selected=' + (await page.locator('.vue-flow__node.selected').count()) + ' btn=' + (await page.locator('[data-testid=export-to-edit]').innerText()))
} catch (e) {
  log('ERR ' + (e instanceof Error ? e.stack : e))
} finally {
  await browser.close()
}
