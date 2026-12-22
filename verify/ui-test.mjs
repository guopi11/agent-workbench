/**
 * 浏览器界面测试（系统 Edge，无头模式）：登录 → 数据分析助手提问、数据卡片、预览抽屉、赞踩、追问
 * → 二创项目列表 → 画布渲染、新建节点、生成面板提交 → 创作助手对话、确认卡拒绝/批准。
 * 每步截图到 screens/，收集控制台报错与页面异常。结果写入 ui-test.log。
 * 依赖服务已启动（可用假模型：FAKE_LLM=1 node start-local.mjs）。
 */
import { chromium } from 'playwright-core'
import { existsSync, mkdirSync, writeFileSync, appendFileSync } from 'node:fs'

const BASE = process.env.BASE_URL ?? 'http://localhost:3000'
const LOG = new URL('./ui-test.log', import.meta.url)
const CARD = '[data-testid=project-card]'
const SHOTS = new URL('./screens/', import.meta.url)
mkdirSync(SHOTS, { recursive: true })
writeFileSync(LOG, `开始 ${new Date().toISOString()}\n`)
const log = s => appendFileSync(LOG, s + '\n')
let failed = 0
const ok = (name, cond, detail) => { if (cond) log(`  ✓ ${name}`); else { failed++; log(`  ✗ ${name} ${detail === undefined ? '' : String(detail).slice(0, 400)}`) } }

const edge = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].find(existsSync)
const browser = await chromium.launch({ executablePath: edge, headless: true })
const consoleErrors = []
const newPage = async () => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' })
  const page = await ctx.newPage()
  page.on('console', m => { if (m.type() === 'error') consoleErrors.push(`[console] ${m.text()}`) })
  page.on('pageerror', e => consoleErrors.push(`[pageerror] ${e.message}`))
  page.on('response', r => { if (r.status() >= 500) consoleErrors.push(`[http ${r.status()}] ${r.url()}`) })
  return page
}
let shot = 0
const snap = (page, name) => page.screenshot({ path: new URL(`${String(++shot).padStart(2, '0')}-${name}.png`, SHOTS).pathname.slice(1), fullPage: false })

async function login(page, username) {
  await page.goto(`${BASE}/login`)
  await page.locator('input').nth(0).fill(username)
  await page.locator('input[type=password]').fill('Agent@123')
  await page.getByRole('button', { name: '登录' }).click()
  await page.waitForURL(u => !u.pathname.startsWith('/login'), { timeout: 15000 })
}

try {
  // ------------------------------------------------------------ 数据分析助手
  log('[数据分析助手]')
  const p1 = await newPage()
  await login(p1, 'zzj')
  await p1.waitForURL(/\/copilot/, { timeout: 10000 }).catch(() => {})
  ok('登录后跳转到数据分析助手', p1.url().includes('/copilot'), p1.url())
  const chatBox = await p1.locator('.chat').boundingBox()
  ok('对话区撑满屏幕高度', chatBox && chatBox.height > 800, chatBox?.height)
  await p1.getByText('你好，张之江').waitFor({ timeout: 10000 })
  await snap(p1, 'copilot-welcome')
  ok('欢迎页与示例问题', await p1.locator('.example').count() >= 5)

  await p1.locator('textarea').fill('昨天消耗前 5 的短剧，带 ROI')
  await p1.keyboard.press('Enter')
  await p1.locator('.card .title').first().waitFor({ timeout: 30000 })
  await p1.locator('.followups .fu').first().waitFor({ timeout: 30000 })
  await snap(p1, 'copilot-answer')
  const answer = await p1.locator('.ai-bubble .md').last().innerText()
  ok('流式回答渲染为 Markdown', answer.includes('结论'), answer)
  ok('规划文字没有留在正文里', !answer.includes('我先查一下'), answer)
  ok('工具步骤展示', await p1.locator('.step').count() >= 1)
  ok('数据卡片表格有数据行', await p1.locator('.card .n-data-table-tr').count() >= 2)
  ok('会话出现在左侧列表', await p1.locator('.conv').count() >= 1)

  await p1.getByRole('button', { name: '查看全部 / 下载' }).first().click()
  await p1.locator('.n-drawer .n-data-table-tr').nth(1).waitFor({ timeout: 15000 })
  await snap(p1, 'copilot-preview-drawer')
  ok('预览抽屉加载完整数据', (await p1.locator('.n-drawer').innerText()).includes('共'))
  const download = p1.waitForEvent('download', { timeout: 15000 })
  await p1.locator('.n-drawer').getByRole('button', { name: '下载 CSV' }).click()
  ok('下载 CSV', (await download).suggestedFilename().endsWith('.csv'))
  await p1.keyboard.press('Escape')
  await p1.locator('.n-drawer').waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {})

  await p1.getByRole('button', { name: '👍 有用' }).last().click()
  await p1.waitForTimeout(500)
  ok('点赞后按钮高亮', (await p1.getByRole('button', { name: '👍 有用' }).last().getAttribute('class'))?.includes('primary'))

  await p1.locator('.followups .fu').first().click()
  await p1.waitForFunction(() => document.querySelectorAll('.msg.user').length >= 2, null, { timeout: 15000 })
  await p1.locator('.followups .fu').nth(3).waitFor({ timeout: 30000 }).catch(() => {})
  ok('点击追问建议发出第二轮', await p1.locator('.msg.user').count() >= 2)

  await p1.reload()
  await p1.locator('.conv').first().click()
  await p1.locator('.ai-bubble .md').first().waitFor({ timeout: 10000 })
  await snap(p1, 'copilot-history')
  ok('刷新后打开历史会话', await p1.locator('.msg.user').count() >= 2)
  ok('历史会话的数据卡片回显', await p1.locator('.card').count() >= 1)
  await p1.close()

  // ------------------------------------------------------------ 二创工作台
  log('\n[二创工作台]')
  const p2 = await newPage()
  await login(p2, 'designer')
  await p2.waitForURL(/\/recreate/, { timeout: 10000 }).catch(() => {})
  ok('设计师登录后跳转到二创工作台', p2.url().includes('/recreate'), p2.url())
  ok('设计师看不到数据分析助手菜单', !(await p2.locator('.nav').innerText()).includes('数据分析助手'))
  await p2.locator(CARD).first().waitFor({ timeout: 10000 })
  await snap(p2, 'recreate-list')
  ok('项目列表', await p2.locator(CARD).count() >= 2)

  await p2.locator(CARD, { hasText: '替身新娘' }).click()
  await p2.locator('.vue-flow__node').first().waitFor({ timeout: 15000 })
  await p2.waitForTimeout(800)
  await snap(p2, 'recreate-canvas')
  const nodeCount = await p2.locator('.vue-flow__node').count()
  ok('画布渲染示例节点（文案、素材组、草稿、结果）', nodeCount >= 6, nodeCount)
  ok('画布连线', await p2.locator('.vue-flow__edge').count() >= 4)
  const flowBox = await p2.locator('.vue-flow').boundingBox()
  const panelBox = await p2.locator('.panel').boundingBox()
  ok('画布撑满屏幕高度', flowBox && flowBox.height > 750, flowBox?.height)
  // 项目页顶部多了一条页签栏（AI 制作 / 轻加工 / 确认入库，约 48px），所以面板高度阈值从 800 放宽到 700
ok('助手面板撑满屏幕高度', panelBox && panelBox.height > 700, panelBox?.height)
  const nodeBox = await p2.locator('.node.material').first().boundingBox()
  ok('节点缩放后仍可读（宽度 ≥ 150px）', nodeBox && nodeBox.width >= 150, nodeBox?.width)

  await p2.locator('[data-testid=side-copy]').click()
  await p2.waitForFunction(n => document.querySelectorAll('.vue-flow__node').length > n, nodeCount, { timeout: 10000 })
  ok('工具栏新建文案节点', await p2.locator('.vue-flow__node').count() === nodeCount + 1)

  // 草稿节点上点「生成」→ 生成面板 → 提交
  const pointsBefore = await p2.locator('[data-testid=points-bar]').innerText()
  await p2.locator('.node.draft').getByRole('button', { name: '生成' }).click()
  await p2.locator('.n-modal').getByRole('button', { name: '提交生成' }).waitFor({ timeout: 5000 })
  await snap(p2, 'recreate-generate-modal')
  ok('生成面板带出草稿提示词', (await p2.locator('.n-modal textarea').inputValue()).includes('婚礼'))
  await p2.locator('.n-modal').getByRole('button', { name: '提交生成' }).click()
  await p2.locator('.status.queued, .status.generating').first().waitFor({ timeout: 10000 })
  ok('提交后画布出现生成中的结果卡', true)
  await p2.waitForFunction(() => !document.querySelector('.status.queued, .status.generating'), null, { timeout: 30000 }).catch(() => {})
  await snap(p2, 'recreate-generated')
  ok('结果卡生成完成（画布自动刷新）', !(await p2.locator('.status.queued, .status.generating').count()))
  ok('积分已扣减', (await p2.locator('[data-testid=points-bar]').innerText()) !== pointsBefore)

  // 创作助手：读画布
  log('\n[创作助手]')
  const input = p2.locator('.panel textarea')
  await input.fill('读一下画布，现在有几个素材组')
  await p2.locator('.panel').getByRole('button', { name: '发送' }).click()
  await p2.locator('.panel .ai .md').last().waitFor({ timeout: 30000 })
  await p2.waitForFunction(() => !document.querySelector('.panel .ops button.n-button--error-type'), null, { timeout: 30000 })
  await snap(p2, 'assistant-overview')
  ok('助手回答', (await p2.locator('.panel .ai .md').last().innerText()).includes('素材组'))
  ok('工具步骤', (await p2.locator('.panel .tool').count()) >= 1)

  // @ 引用 + 删除 → 确认卡 → 拒绝
  await p2.locator('.node.material', { hasText: '素材组2' }).getByRole('button', { name: '@' }).click()
  ok('@ 引用节点出现在输入区', (await p2.locator('.panel .chips').innerText()).includes('素材组2'))
  await input.fill('把未连线的素材组删掉')
  await p2.locator('.panel').getByRole('button', { name: '发送' }).click()
  await p2.locator('.panel .card').getByRole('button', { name: '拒绝' }).waitFor({ timeout: 30000 })
  await snap(p2, 'assistant-confirm-card')
  const cardText = await p2.locator('.panel .card').innerText()
  ok('确认卡列出影响对象（中文类型名）', cardText.includes('素材组2') && cardText.includes('（素材组') && !cardText.includes('material'), cardText)
  await p2.locator('.panel .card').getByRole('button', { name: '拒绝' }).click()
  await p2.getByText('好的，没有删除').waitFor({ timeout: 30000 })
  ok('拒绝后素材组仍在画布上', await p2.locator('.node.material', { hasText: '素材组2' }).count() === 1)

  // 再次删除 → 批准
  await input.fill('把未连线的素材组删掉')
  await p2.locator('.panel').getByRole('button', { name: '发送' }).click()
  await p2.locator('.panel .card').getByRole('button', { name: '确认执行' }).waitFor({ timeout: 30000 })
  await p2.locator('.panel .card').getByRole('button', { name: '确认执行' }).click()
  await p2.getByText('已删除该素材组').waitFor({ timeout: 30000 })
  await p2.waitForFunction(() => ![...document.querySelectorAll('.node.material')].some(n => n.textContent.includes('素材组2')), null, { timeout: 10000 }).catch(() => {})
  await snap(p2, 'assistant-after-delete')
  ok('批准后画布上的素材组被删除', await p2.locator('.node.material', { hasText: '素材组2' }).count() === 0)

  // 刷新后会话恢复
  await p2.reload()
  await p2.locator('.panel .msg').first().waitFor({ timeout: 15000 })
  ok('刷新后助手会话恢复', await p2.locator('.panel .msg.user').count() >= 3)
  await p2.close()
} catch (e) {
  failed++
  log(`  ✗ 异常中断：${e.message.split('\n')[0]}`)
}

log('\n[浏览器报错]')
const errs = consoleErrors.filter(e => !e.includes('favicon'))
ok('没有控制台报错、页面异常或 5xx', errs.length === 0, errs.slice(0, 10).join('\n    '))
await browser.close()
log(failed ? `\n失败 ${failed} 项` : '\n全部通过')
log('UI_DONE')
