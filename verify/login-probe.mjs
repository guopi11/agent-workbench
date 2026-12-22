// 看登录页「调试账号」那一行实际显示什么（3000 = Docker，3101 = 开发服务）
import { chromium } from 'playwright-core'
import { existsSync, writeFileSync } from 'node:fs'
const edge = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].find(existsSync)
const browser = await chromium.launch({ executablePath: edge, headless: true })
const out = []
for (const base of ['http://localhost:3000', 'http://localhost:3101']) {
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 800 }, locale: 'zh-CN' })
  const page = await ctx.newPage()
  await page.goto(`${base}/login`)
  await page.locator('input').first().waitFor({ timeout: 20000 })
  await page.waitForTimeout(800)
  const text = (await page.locator('body').innerText()).replace(/\s+/g, ' ')
  const first = await page.locator('input').first().inputValue()
  out.push(`${base} 预填账号=${first} | ${text.slice(0, 300)}`)
  if (base.endsWith('3000')) await page.screenshot({ path: new URL('./screens-ui/login-3000.png', import.meta.url).pathname.slice(1) })
  await ctx.close()
}
writeFileSync(new URL('./login-probe.out', import.meta.url), out.join('\n') + '\n')
await browser.close()
