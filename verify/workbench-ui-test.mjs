/**
 * 二创工作台（任务列表 + 画布界面）浏览器测试：node verify/workbench-ui-test.mjs
 * 依赖：服务已启动（默认 http://localhost:3101，库 agent_s1 已 seed）；先 node verify/clear-rate.mjs 1。
 * 覆盖：任务列表（筛选、非创建人卡片菜单、新建 / 编辑 / 复制 / 删除、分页区）、同组只读视图、旧地址跳转、
 *       画布工具栏（侧栏新建、端口「+」、资产选择器、多选条、模式条、Delete 键、助手停靠栏收起记忆）。
 * 改动都发生在测试自己新建的项目里，结束时删除；不动种子项目。
 * 截图到 verify/screens-ui/，结果写 verify/workbench-ui-test.log。
 */
import { chromium } from 'playwright-core'
import { existsSync, mkdirSync, writeFileSync, appendFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const here = path.dirname(fileURLToPath(import.meta.url))
const BASE = process.env.BASE_URL ?? 'http://localhost:3101'
const LOG = path.join(here, process.env.LOG_NAME ?? 'workbench-ui-test.log')
const SHOTS = path.join(here, 'screens-ui')
mkdirSync(SHOTS, { recursive: true })
writeFileSync(LOG, `开始 ${new Date().toISOString()}  ${BASE}\n`)
const log = s => appendFileSync(LOG, s + '\n')
let failed = 0
let passed = 0
const ok = (name, cond, detail) => { if (cond) { passed++; log(`  ✓ ${name}`) } else { failed++; log(`  ✗ ${name} ${detail === undefined ? '' : String(detail).slice(0, 400)}`) } }
const edge = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].find(existsSync)
const browser = await chromium.launch({ executablePath: edge, headless: true })
const errors = []
const T = id => `[data-testid=${id}]`
const CARD = T('project-card')
let shot = 100

async function newPage() {
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 960 }, locale: 'zh-CN' })
  const page = await ctx.newPage()
  page.on('console', m => { if (m.type() === 'error') errors.push(`[console] ${m.text().slice(0, 300)}`) })
  page.on('pageerror', e => errors.push(`[pageerror] ${e.message}`))
  page.on('response', r => { if (r.status() >= 500) errors.push(`[http ${r.status()}] ${r.url()}`) })
  return page
}
const snap = (page, name) => page.screenshot({ path: path.join(SHOTS, `${++shot}-wb-${name}.png`) })
async function login(page, username) {
  await page.goto(`${BASE}/login`)
  await page.locator('input').nth(0).fill(username)
  await page.locator('input[type=password]').fill('Agent@123')
  await page.getByRole('button', { name: '登录' }).click()
  await page.waitForURL(u => !u.pathname.startsWith('/login'), { timeout: 20000 })
}
const toast = async (page, re, timeout = 8000) => {
  try { await page.locator('.n-message').filter({ hasText: re }).first().waitFor({ timeout }); return true } catch { return false }
}
const nodes = page => page.locator('.vue-flow__node')
const waitNodes = async (page, n, timeout = 8000) => { try { await page.waitForFunction(c => document.querySelectorAll('.vue-flow__node').length === c, n, { timeout }); return true } catch { return false } }
/** 节点可能被平移到视野外，直接触发 DOM click */
const domClick = (loc) => loc.evaluate(el => el.click())
const openList = async page => {
  await page.goto(`${BASE}/recreate`)
  await page.locator(CARD).first().waitFor({ timeout: 30000 })
}

try {
  const page = await newPage()
  await login(page, 'designer')

  // ------------------------------------------------------------ 任务列表
  log('[任务列表]')
  await openList(page)
  const summary = await page.locator(T('filter-summary')).innerText()
  ok('默认筛选「最近7天 · 仅本人」', /最近7天/.test(summary) && /仅本人/.test(summary), summary)
  ok('第一格是「新建项目」虚线卡', (await page.locator(T('new-project-card')).count()) === 1)
  const ownCards = await page.locator(CARD).count()
  ok('列出本人的项目卡片', ownCards >= 2, ownCards)
  ok('卡片有三行信息：名称 / 剧ID + 积分 / 设计师 + 时间', /剧ID\s*\d+/.test(await page.locator(CARD).first().innerText()) && /\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}/.test(await page.locator(CARD).first().innerText()))
  ok('卡片有封面图', (await page.locator(`${CARD} img`).count()) >= 1)
  ok('Tab：任务列表可用、AI制作 / 轻加工在没选项目时置灰', await page.locator('.tabbar .n-tabs-tab--disabled').count() >= 2)
  await snap(page, 'list')

  // 筛选：按项目名称
  await page.locator(T('filter-toggle')).click()
  await page.locator(T('filter-panel')).waitFor()
  await page.locator(T('filter-panel')).getByPlaceholder('模糊匹配').first().fill('替身')
  await page.locator(T('filter-search')).click()
  await page.waitForTimeout(800)
  ok('按项目名称「替身」筛选后只剩匹配的卡片', (await page.locator(CARD).count()) === 1 && (await page.locator(CARD).first().innerText()).includes('替身'), await page.locator(CARD).count())
  ok('摘要条显示项目名称条件', (await page.locator(T('filter-summary')).innerText()).includes('项目名称：替身'))
  await page.locator(T('filter-toggle')).click()
  await page.locator(T('filter-panel')).getByRole('button', { name: '重置' }).click()
  await page.waitForTimeout(800)
  ok('重置后恢复默认筛选', (await page.locator(CARD).count()) === ownCards && !(await page.locator(T('filter-summary')).innerText()).includes('项目名称'))

  // 清空设计师 → 看到同组同事的项目，且非创建人只有「复制项目」
  await page.locator(T('filter-toggle')).click()
  const designerSelect = page.locator(T('filter-panel')).locator('.n-select').first()
  await designerSelect.hover()
  await page.locator(T('filter-panel')).locator('.n-base-clear__clear').first().click({ force: true }).catch(e => log('    清除设计师失败：' + e.message.split('\n')[0]))
  await page.locator(T('filter-search')).click()
  await page.waitForTimeout(900)
  const allCards = await page.locator(CARD).count()
  ok('清空设计师后能看到同组同事的项目', allCards > ownCards, `${ownCards} -> ${allCards}`)
  ok('摘要条显示「全部设计师」', (await page.locator(T('filter-summary')).innerText()).includes('全部设计师'))
  const peer = page.locator(CARD).filter({ hasNotText: '设计师小周' }).first()
  const peerName = (await peer.innerText()).replace(/\s+/g, ' ')
  await peer.hover()
  await peer.locator(T('project-menu')).click()
  await page.waitForTimeout(300)
  const menuText = await page.locator('.n-dropdown-menu').innerText()
  ok('非创建人的卡片菜单只有「复制项目」', menuText.includes('复制项目') && !menuText.includes('删除项目') && !menuText.includes('编辑项目信息'), menuText)
  await snap(page, 'peer-menu')
  await page.keyboard.press('Escape')

  // 点同事的卡片 → 只读视图
  await peer.click()
  await page.locator(T('project-bar')).waitFor({ timeout: 30000 })
  await page.waitForTimeout(1200)
  ok('同事的项目是只读视图（只读标签）', (await page.locator(T('readonly-tag')).count()) === 1, peerName.slice(0, 40))
  ok('只读：没有左侧工具栏、没有助手停靠栏、没有「AI 写前贴」', (await page.locator(T('side-toolbar')).count()) === 0 && (await page.locator(T('assistant-dock')).count()) === 0 && (await page.locator(T('ai-preroll')).count()) === 0)
  ok('只读：「轻加工」页签置灰', (await page.locator('.tabbar .n-tabs-tab--disabled', { hasText: '轻加工' }).count()) === 1)
  await snap(page, 'readonly')
  // 同事的项目可能是空画布；有节点时再验证多选条
  if (await nodes(page).count()) {
    await domClick(nodes(page).first())
    await page.waitForTimeout(300)
    ok('只读：多选条里没有删除和导出', (await page.locator(T('selection-bar')).count()) === 1 && (await page.locator(T('selection-delete')).count()) === 0 && (await page.locator(T('export-to-edit')).count()) === 0)
  }
  await page.locator(T('project-bar')).locator('.back').click()
  await page.locator(CARD).first().waitFor({ timeout: 10000 })
  ok('项目条的返回箭头回到任务列表', (await page.locator('.tabbar .n-tabs-tab--active', { hasText: '任务列表' }).count()) === 1)

  // ------------------------------------------------------------ 新建 → 编辑 → 画布操作 → 复制 → 删除
  log('[新建项目与画布操作]')
  await openList(page)
  await page.locator(T('new-project-card')).click()
  await page.locator(T('project-info-submit')).waitFor()
  await snap(page, 'new-modal')
  await page.locator(T('project-info-submit')).click() // 名称不填
  await page.waitForURL(/projectId=\d+/, { timeout: 15000 })
  const newId = Number(new URL(page.url()).searchParams.get('projectId'))
  ok('新建（名称不填）后直接进入该项目的画布', newId > 0 && /tab=canvas/.test(page.url()), page.url())
  await page.locator(T('project-name')).waitFor({ timeout: 15000 })
  const autoName = await page.locator(T('project-name')).innerText()
  ok('项目条显示自动命名的项目名', autoName.length > 0 && /\d{4}-\d{4}/.test(autoName), autoName)
  ok('空画布没有节点，并显示「画布还是空的」提示', (await waitNodes(page, 0)) && (await page.locator(T('canvas-empty')).count()) === 1)

  // 侧栏新建文案
  await page.locator(T('side-copy')).click()
  ok('侧栏「前贴文案」新建一个文案节点，空画布提示消失', (await waitNodes(page, 1)) && (await page.locator(T('canvas-empty')).count()) === 0)
  await page.waitForTimeout(500)
  // 端口「+」建素材组
  await domClick(page.locator('.node.copy').locator(T('port-add')))
  ok('文案的端口「+」新建并连上一个素材组', await waitNodes(page, 2))
  ok('文案节点显示「已关联 1 个参考素材组」', (await page.locator('.node.copy').innerText()).includes('已关联 1 个参考素材组'))
  // 文案失焦保存
  const ta = page.locator('.node.copy textarea')
  await ta.fill('测试文案：婚礼现场')
  await page.locator('.ap-stage').click({ position: { x: 700, y: 40 } })
  await page.waitForTimeout(800)
  ok('文案输入后失焦自动保存，计数更新', (await page.locator('.node.copy').innerText()).includes('9/500'), await page.locator('.node.copy').innerText())
  // 侧栏资产库 → 创建空素材组
  await page.locator(T('side-assets')).click()
  await page.locator('.n-modal').getByRole('button', { name: /创建空素材组|创建素材组/ }).waitFor({ timeout: 5000 })
  await snap(page, 'asset-picker')
  await page.locator('.n-modal').getByRole('button', { name: /创建空素材组|创建素材组/ }).click()
  ok('资产库创建（空）素材组', await waitNodes(page, 3))
  // 素材组端口「+」菜单 → 图片草稿
  await domClick(page.locator('.node.material').first().locator(T('port-add')))
  await page.locator('.n-dropdown-menu').getByText('图片草稿').click()
  ok('素材组端口「+」菜单新建图片草稿', await waitNodes(page, 4))
  // 侧栏图片 / 视频草稿
  await page.locator(T('side-image')).click()
  await page.locator(T('side-video')).click()
  ok('侧栏「图片生成」「视频生成」各新建一个草稿', await waitNodes(page, 6))
  await page.waitForTimeout(800)
  await snap(page, 'new-project-canvas')
  ok('保存状态显示已保存', /已保存/.test(await page.locator(T('save-status')).innerText()))

  // 选择 / 平移模式、缩放菜单
  const hint1 = await page.locator(T('mode-bar')).innerText()
  await page.locator(T('mode-pan')).click()
  const hint2 = await page.locator(T('mode-bar')).innerText()
  ok('切到平移模式后提示文字变化', hint1 !== hint2 && hint2.includes('移动画布'), hint2)
  await page.locator(T('mode-select')).click()
  await page.locator(T('zoom-menu')).click()
  await page.locator('.n-dropdown-menu').getByText('重置为 100%').click()
  await page.waitForTimeout(500)
  ok('缩放菜单「重置为 100%」', (await page.locator(T('zoom-menu')).innerText()).includes('100%'), await page.locator(T('zoom-menu')).innerText())
  await page.locator(T('zoom-menu')).click()
  await page.locator('.n-dropdown-menu').getByText('适应画布').click()
  await page.waitForTimeout(600)

  // 选中 → 多选条 → ✕
  await domClick(page.locator('.vue-flow__node').first())
  await page.waitForTimeout(300)
  ok('点节点后出现多选条「已选 1 个节点」', (await page.locator(T('selection-bar')).count()) === 1 && (await page.locator(T('selection-bar')).innerText()).includes('已选 1 个节点'))
  ok('没有成功的视频结果时「导出到轻加工」禁用', await page.locator(T('export-to-edit')).isDisabled())
  await page.locator(T('selection-clear')).click()
  await page.waitForTimeout(300)
  ok('点 ✕ 取消选择，多选条消失', (await page.locator(T('selection-bar')).count()) === 0)

  // Delete 键 → 确认框 → 取消 / 删除
  await domClick(page.locator('.node.draft').first())
  await page.waitForTimeout(300)
  await page.keyboard.press('Delete')
  await page.locator('.n-dialog').waitFor({ timeout: 5000 })
  ok('选中节点按 Delete 弹出删除确认框', (await page.locator('.n-dialog').innerText()).includes('删除'))
  await page.locator('.n-dialog').getByRole('button', { name: '取消' }).click()
  await page.waitForTimeout(400)
  ok('取消后节点还在', (await nodes(page).count()) === 6)
  await page.keyboard.press('Delete')
  await page.locator('.n-dialog').waitFor({ timeout: 5000 })
  await page.locator('.n-dialog').getByRole('button', { name: '删除' }).click()
  ok('确认后选中的节点被删除', await waitNodes(page, 5))

  // 助手停靠栏收起 / 展开 / 刷新后记忆
  await page.locator(T('assistant-collapse')).click()
  await page.waitForTimeout(300)
  ok('点「收起」后停靠栏隐藏、右下角出现「创作助手」按钮', !(await page.locator(T('assistant-dock')).isVisible()) && (await page.locator(T('assistant-open')).count()) === 1)
  await snap(page, 'dock-collapsed')
  await page.reload()
  await page.locator(T('project-name')).waitFor({ timeout: 20000 })
  await page.waitForTimeout(1200)
  ok('刷新后收起状态被记住', !(await page.locator(T('assistant-dock')).isVisible()))
  ok('刷新后画布内容还在（5 个节点），文案内容保留', (await nodes(page).count()) === 5 && (await page.locator('.node.copy textarea').inputValue()) === '测试文案：婚礼现场')
  await page.locator(T('assistant-open')).click()
  await page.waitForTimeout(300)
  ok('点「创作助手」按钮重新展开', await page.locator(T('assistant-dock')).isVisible())

  // 编辑项目信息
  await page.locator(T('tab-list')).click()
  await page.locator(CARD).first().waitFor({ timeout: 10000 })
  const mine = page.locator(CARD).filter({ hasText: autoName })
  ok('任务列表里能看到新建的项目', (await mine.count()) === 1)
  ok('任务列表自动刷新：新项目出现在第一张项目卡', (await page.locator(CARD).first().innerText()).includes(autoName))
  await mine.hover()
  await mine.locator(T('project-menu')).click()
  await page.locator('.n-dropdown-menu').getByText('编辑项目信息').click()
  await page.locator(T('project-name-input')).waitFor()
  await page.locator(T('project-name-input')).locator('input').fill('UI测试项目')
  await page.locator(T('project-drama-select')).click()
  await page.locator('.n-base-select-option').first().click()
  await page.locator(T('project-info-submit')).click()
  await page.waitForTimeout(1000)
  const edited = page.locator(CARD).filter({ hasText: 'UI测试项目' })
  ok('编辑项目信息：改名并关联剧目后卡片更新', (await edited.count()) === 1 && /剧ID\s*\d+/.test(await edited.innerText()), await edited.allInnerTexts())

  // 复制
  await edited.hover()
  await edited.locator(T('project-menu')).click()
  await page.locator('.n-dropdown-menu').getByText('复制项目').click()
  ok('复制项目提示成功', await toast(page, /已复制为/))
  await page.waitForTimeout(900)
  const copy = page.locator(CARD).filter({ hasText: 'UI测试项目 副本' })
  ok('列表里出现「…副本」卡片，带「复制」角标', (await copy.count()) === 1 && (await copy.innerText()).includes('复制'), await page.locator(CARD).allInnerTexts())
  await copy.hover()
  ok('悬浮显示来源项目 ID', (await copy.innerText()).includes('来源项目 ID'))
  await snap(page, 'copied')
  await copy.click()
  await nodes(page).first().waitFor({ timeout: 20000 })
  ok('复制出来的画布内容与原项目一致（5 个节点）', await waitNodes(page, 5))
  await page.locator(T('tab-list')).click()
  await page.locator(CARD).first().waitFor({ timeout: 10000 })

  // 删除（复制品和原测试项目）
  for (const name of ['UI测试项目 副本', 'UI测试项目']) {
    const c = page.locator(CARD).filter({ hasText: name }).last()
    await c.hover()
    await c.locator(T('project-menu')).click()
    await page.locator('.n-dropdown-menu').getByText('删除项目').click()
    await page.locator('.n-dialog').getByRole('button', { name: '删除' }).click()
    await page.waitForTimeout(900)
  }
  ok('删除后两个测试项目都不在列表里', (await page.locator(CARD).filter({ hasText: 'UI测试项目' }).count()) === 0)

  // ------------------------------------------------------------ 地址
  log('[地址与跳转]')
  await page.goto(`${BASE}/recreate/1?tab=canvas`)
  await page.waitForURL(/\/recreate\?projectId=1/, { timeout: 20000 })
  ok('/recreate/1?tab=canvas 跳转到 /recreate?projectId=1&tab=canvas', /projectId=1/.test(page.url()) && /tab=canvas/.test(page.url()), page.url())
  await page.locator(T('project-name')).waitFor({ timeout: 20000 })
  ok('跳转后直接显示该项目的画布', (await page.locator(T('project-name')).innerText()).length > 0)
  await page.goto(`${BASE}/recreate?tab=canvas`)
  await page.waitForTimeout(1500)
  ok('没有项目 ID 时停在任务列表', (await page.locator(T('new-project-card')).count()) === 1)
  await page.goto(`${BASE}/recreate?projectId=999999`)
  await page.waitForTimeout(2500)
  ok('不存在的项目显示错误提示和返回按钮', (await page.getByText('返回任务列表').count()) >= 1, await page.locator('body').innerText().then(t => t.slice(0, 200)))

  // ------------------------------------------------------------ 其他组看不到
  log('[权限]')
  const other = await newPage()
  await login(other, 'zzj')
  await other.goto(`${BASE}/recreate`)
  await other.waitForTimeout(2500)
  ok('其他组账号的任务列表没有设计组的项目', (await other.locator(CARD).count()) === 0)
  await other.goto(`${BASE}/recreate?projectId=1`)
  await other.waitForTimeout(2500)
  ok('其他组账号直接打开设计组项目：显示错误而不是画布', (await other.locator(T('project-name')).count()) === 0)

  // 上面故意打开了不存在 / 无权的项目，浏览器会把这些 404 记成控制台错误，属于预期
  const real = errors.filter(e => !/status of 404/.test(e))
  ok('没有 5xx / 页面异常 / 其它控制台报错（预期的 404 除外）', real.length === 0, real.slice(0, 5).join(' || '))
  if (real.length) log(real.map(e => '    ' + e).join('\n'))
} catch (e) {
  failed++
  log(`✗ 脚本异常 ${e instanceof Error ? e.stack : e}`)
} finally {
  log(`\n通过 ${passed}，失败 ${failed}`)
  log('WB_DONE')
  await browser.close()
}
process.exit(failed ? 1 : 0)
