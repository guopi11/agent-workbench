// 排查 ui-test 里「工具栏新建文案后点草稿的生成按钮」超时：截图并打印草稿节点位置、画布视口、点击是否被遮挡
import { chromium } from 'playwright-core'
import { existsSync, writeFileSync, appendFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const here = path.dirname(fileURLToPath(import.meta.url))
const BASE = process.env.BASE_URL ?? 'http://localhost:3101'
const LOG = path.join(here, 'draft-probe.log')
writeFileSync(LOG, 'start\n')
const log = s => appendFileSync(LOG, s + '\n')
const edge = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].find(existsSync)
const browser = await chromium.launch({ executablePath: edge, headless: true })
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' })
const p = await ctx.newPage()
try {
  await p.goto(`${BASE}/login`)
  await p.locator('input').nth(0).fill('designer')
  await p.locator('input[type=password]').fill('Agent@123')
  await p.getByRole('button', { name: '登录' }).click()
  await p.waitForURL(u => !u.pathname.startsWith('/login'), { timeout: 20000 })
  await p.locator('[data-testid=project-card]', { hasText: '替身新娘' }).click()
  await p.locator('.vue-flow__node').first().waitFor({ timeout: 20000 })
  await p.waitForTimeout(1500)
  const info = async tag => {
    const r = await p.evaluate(() => {
      const box = el => { const b = el.getBoundingClientRect(); return [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)] }
      const flow = document.querySelector('.vue-flow')
      return { flow: box(flow), drafts: [...document.querySelectorAll('.node.draft')].map(el => ({ box: box(el), btn: [...el.querySelectorAll('button')].map(b => b.textContent.trim() + ':' + box(b).join(',')) })), nodes: document.querySelectorAll('.vue-flow__node').length }
    })
    log(`${tag} ${JSON.stringify(r)}`)
  }
  await info('before')
  await p.locator('[data-testid=side-copy]').click()
  await p.waitForTimeout(1200)
  await info('after-copy')
  await p.screenshot({ path: path.join(here, 'screens-ui', 'draft-probe.png') })
  const btn = p.locator('.node.draft').getByRole('button', { name: '生成' })
  log(`匹配的生成按钮数：${await btn.count()}`)
  // 连续 30 帧记录按钮位置，看它是不是一直在动，以及 rAF 是否正常
  const frames = await p.evaluate(() => new Promise(resolve => {
    const out = []
    const b = document.querySelector('.node.draft button.btn.primary')
    let n = 0
    const t0 = performance.now()
    const step = () => {
      const r = b.getBoundingClientRect()
      out.push(`${Math.round(performance.now() - t0)}ms:${r.x.toFixed(2)},${r.y.toFixed(2)},${r.width.toFixed(2)}`)
      if (++n < 30) requestAnimationFrame(step); else resolve(out)
    }
    requestAnimationFrame(step)
  }))
  log('帧：' + frames.slice(0, 3).join(' | ') + ' ... ' + frames.slice(-1))
  const anims = await p.evaluate(() => document.getAnimations().map(a => `${a.constructor.name}:${a.animationName ?? a.transitionProperty}@${(a.effect?.target?.className?.toString?.() ?? '').slice(0, 40)}:${a.playState}`))
  log('动画：' + JSON.stringify(anims))
  const anc = await p.evaluate(() => { const out = []; let el = document.querySelector('.node.draft button.btn.primary'); while (el && el !== document.body) { const cs = getComputedStyle(el); out.push(`${el.tagName}.${(el.className || '').toString().slice(0, 30)} tr=${cs.transform === 'none' ? '-' : 'y'} vis=${cs.visibility} disp=${cs.display} op=${cs.opacity} pe=${cs.pointerEvents}`); el = el.parentElement } return out })
  log('祖先：' + anc.join(' <- '))
  const b1 = btn.first()
  const step = async (name, fn) => { const t = Date.now(); try { const r = await fn(); log(`${name}: ok ${JSON.stringify(r) ?? ''} ${Date.now() - t}ms`) } catch (e) { log(`${name}: 失败 ${Date.now() - t}ms ${e.message.split('\n').slice(0, 12).join(' | ')}`) } }
  await step('isVisible', () => b1.isVisible())
  await step('isEnabled', () => b1.isEnabled())
  await step('boundingBox', () => b1.boundingBox())
  await step('scrollIntoViewIfNeeded', () => b1.scrollIntoViewIfNeeded({ timeout: 3000 }))
  await step('hover', () => b1.hover({ timeout: 3000 }))
  await step('click trial', () => b1.click({ timeout: 3000, trial: true }))
  await step('dispatch rAF in page via waitForFunction', () => p.waitForFunction(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true)))), null, { timeout: 3000 }))
  try { await b1.click({ timeout: 5000, force: true }); log('force 点击成功') } catch (e) { log('force 点击失败：' + e.message.split('\n')[0]) }
  try { await btn.first().click({ timeout: 5000 }); log('点击成功') } catch (e) { log('点击失败：' + e.message.split('\n').slice(0, 6).join(' | ')) }
} catch (e) {
  log('异常：' + e.message.split('\n')[0])
}
log('PROBE_DONE')
await browser.close()
