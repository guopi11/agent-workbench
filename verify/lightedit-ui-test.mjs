/**
 * 轻加工 + 确认入库 浏览器界面测试（系统 Edge，无头）：node verify/lightedit-ui-test.mjs
 * 依赖：服务已启动（默认 http://localhost:3101，库 agent_s1 已 seed，ffmpeg 可用）；先 node verify/clear-rate.mjs 1。
 * 覆盖：二创项目页签（AI 制作 / 轻加工 / 确认入库）、素材面板加入时间线、真实播放、分割 / 撤销 / 重做、
 *       文字 / BGM / 模糊 / 转场、导出（文字烘焙 + 提交）、确认入库（确认 / 取消入库 / 退回重做恢复时间线）、
 *       画布「导出到轻加工」、项目列表页的确认入库页签。
 * 截图到 verify/screens-lightedit/，收集控制台报错与页面异常；结果写 verify/lightedit-ui-test.log。
 */
import { chromium } from 'playwright-core'
import { existsSync, mkdirSync, writeFileSync, appendFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const here = path.dirname(fileURLToPath(import.meta.url))
const BASE = process.env.BASE_URL ?? 'http://localhost:3101'
const LOG = path.join(here, 'lightedit-ui-test.log')
const SHOTS = path.join(here, 'screens-lightedit')
const RENDER_WAIT_MS = Number(process.env.RENDER_WAIT_MS ?? 240000)
mkdirSync(SHOTS, { recursive: true })
writeFileSync(LOG, `开始 ${new Date().toISOString()}  ${BASE}\n`)
const log = s => appendFileSync(LOG, s + '\n')
let failed = 0
let passed = 0
const ok = (name, cond, detail) => { if (cond) { passed++; log(`  ✓ ${name}`) } else { failed++; log(`  ✗ ${name} ${detail === undefined ? '' : String(detail).slice(0, 400)}`) } }
const edge = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].find(existsSync)
const browser = await chromium.launch({ executablePath: edge, headless: true, args: ['--autoplay-policy=no-user-gesture-required'] })
const consoleErrors = []
let shot = 0

async function newPage() {
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 960 }, locale: 'zh-CN' })
  const page = await ctx.newPage()
  page.on('console', m => { if (m.type() === 'error') consoleErrors.push(`[console] ${m.text().slice(0, 300)}`) })
  page.on('pageerror', e => consoleErrors.push(`[pageerror] ${e.message}`))
  page.on('response', r => { if (r.status() >= 500) consoleErrors.push(`[http ${r.status()}] ${r.url()}`) })
  return page
}
const snap = (page, name) => page.screenshot({ path: path.join(SHOTS, `${String(++shot).padStart(2, '0')}-${name}.png`) })
async function login(page, username) {
  await page.goto(`${BASE}/login`)
  await page.locator('input').nth(0).fill(username)
  await page.locator('input[type=password]').fill('Agent@123')
  await page.getByRole('button', { name: '登录' }).click()
  await page.waitForURL(u => !u.pathname.startsWith('/login'), { timeout: 20000 })
}
const T = id => `[data-testid=${id}]`
const count = (page, id) => page.locator(T(id)).count()
const shell = page => page.locator('.tabbar .n-tabs-tab')
const gotoTab = async (page, label) => { await shell(page).filter({ hasText: label }).first().click(); await page.waitForTimeout(500) }
const toast = async (page, re, timeout = 15000) => {
  try { await page.locator('.n-message').filter({ hasText: re }).first().waitFor({ timeout }); return true } catch { return false }
}

try {
  const page = await newPage()
  await login(page, 'designer')

  // ------------------------------------------------------------ 页签与素材
  log('[页签与素材]')
  await page.goto(`${BASE}/recreate/1`)
  await page.waitForSelector('.tabbar .n-tabs', { timeout: 30000 })
  await page.waitForTimeout(1200)
  const tabs = (await shell(page).allInnerTexts()).map(s => s.trim())
  ok('工作台有 任务列表 / AI制作 / 轻加工 / 确认入库 四个页签，/recreate/1 跳到 ?projectId=1', ['任务列表', 'AI制作', '轻加工', '确认入库'].every(t => tabs.includes(t)) && /projectId=1/.test(page.url()), `${tabs.join('|')} ${page.url()}`)
  ok('没选节点时不出现多选条和「导出到轻加工」', (await count(page, 'export-to-edit')) === 0 && (await count(page, 'selection-bar')) === 0)
  await snap(page, 'canvas')

  await gotoTab(page, '轻加工')
  await page.waitForSelector(T('light-editor'), { timeout: 20000 })
  await page.locator('.le .left .item').first().waitFor({ timeout: 20000 })
  ok('素材面板列出正片 / AI 视频', (await page.locator('.le .left .item').count()) >= 6)
  await page.waitForTimeout(1200)
  await snap(page, 'editor-empty')

  // ------------------------------------------------------------ 加入时间线 / 播放
  log('[时间线与播放]')
  await page.locator('.le .left .range input').nth(1).fill('2')
  await page.locator('.le .left .range input').nth(1).press('Tab')
  await page.getByRole('button', { name: '添加到时间线' }).click()
  await page.waitForTimeout(800)
  ok('第 1 到 2 集加入后视频轨有 2 段', (await count(page, 'tl-video-clip')) === 2, await count(page, 'tl-video-clip'))
  const topText = await page.locator('.le .top').innerText()
  ok('总时长 103.0 秒（48 + 55）', /总时长\s*103\.0/.test(topText), topText.replace(/\s+/g, ' '))
  await page.waitForTimeout(1500)
  await snap(page, 'editor-2-episodes')

  const t0 = await page.locator(T('play-time')).innerText()
  await page.locator(T('play-toggle')).click()
  // 机器忙（模型推理 / 渲染同时在跑）时视频加载会慢，最多等 12 秒看播放头动起来
  let t1 = t0
  for (let i = 0; i < 24 && t1 === t0; i++) { await page.waitForTimeout(500); t1 = await page.locator(T('play-time')).innerText() }
  await page.waitForTimeout(500)
  const cur = await page.evaluate(() => [...document.querySelectorAll('[data-testid=preview-player] video')].map(v => v.currentTime).sort((a, b) => b - a)[0] ?? 0)
  await page.locator(T('play-toggle')).click()
  ok('点播放后播放头前进', t0 !== t1 && !/^00:00\.00 \//.test(t1), `${t0} -> ${t1}`)
  ok('预览 video 元素真的在播放（currentTime > 0）', cur > 0, cur)

  // 点标尺把播放头放到第 1 段中间，再选中第 1 段分割
  const ruler = await page.locator('.lane.ruler').first().boundingBox()
  await page.mouse.click(ruler.x + 240, ruler.y + 10)
  await page.waitForTimeout(500)
  await page.locator(T('tl-video-clip')).nth(0).click({ position: { x: 30, y: 12 } })
  await page.waitForTimeout(200)
  ok('选中片段后参数面板出现「视频片段」', /视频片段/.test(await page.locator('.le .right').innerText()))
  await page.locator(T('btn-split')).click()
  await page.waitForTimeout(600)
  ok('分割后视频轨变成 3 段', (await count(page, 'tl-video-clip')) === 3, await count(page, 'tl-video-clip'))
  await page.locator(T('btn-undo')).click()
  await page.waitForTimeout(300)
  ok('撤销后回到 2 段', (await count(page, 'tl-video-clip')) === 2)
  await page.locator(T('btn-redo')).click()
  await page.waitForTimeout(300)
  ok('重做后又是 3 段', (await count(page, 'tl-video-clip')) === 3)
  await snap(page, 'editor-split')

  // 拖拽：先清空，把第 3 集拖进时间线，再把第 1 集拖到最左热区（插到最前）
  await page.getByRole('button', { name: '清空' }).click()
  await page.waitForTimeout(400)
  await page.locator('.le .left .item').nth(2).dragTo(page.locator(`${T('timeline')} .body`), { targetPosition: { x: 400, y: 60 } })
  await page.waitForTimeout(600)
  ok('把正片拖到时间线后插入一段', (await count(page, 'tl-video-clip')) === 1, await count(page, 'tl-video-clip'))
  await page.locator('.le .left .item').nth(0).dragTo(page.locator(`${T('timeline')} .body`), { targetPosition: { x: 84, y: 60 } })
  await page.waitForTimeout(600)
  ok('再拖一条到最左热区，变成 2 段且新的在最前', (await count(page, 'tl-video-clip')) === 2 && /EP01/.test(await page.locator(T('tl-video-clip')).first().innerText()), await page.locator(T('tl-video-clip')).first().innerText())

  // ------------------------------------------------------------ 换成 AI 视频，做完整剪辑
  log('[文字 / BGM / 模糊 / 转场]')
  await page.getByRole('button', { name: '清空' }).click()
  await page.waitForTimeout(500)
  ok('清空后视频轨没有片段', (await count(page, 'tl-video-clip')) === 0)
  // 画布里已完成的 AI 视频数量随环境而变（主库种子 2 个，跑过生成测试的开发库更多），每个 5 秒
  const nAi = Number((await page.locator('.le .left').innerText()).match(/AI 视频（(\d+)）/)?.[1] ?? 0)
  ok('素材面板里至少有 2 个 AI 视频', nAi >= 2, nAi)
  await page.getByRole('button', { name: '全部添加' }).click()
  await page.waitForTimeout(1500)
  ok(`AI 视频「全部添加」后有 ${nAi} 段`, (await count(page, 'tl-video-clip')) === nAi, await count(page, 'tl-video-clip'))
  ok(`总时长 ${(nAi * 5).toFixed(1)} 秒（${nAi} × 5 秒）`, (await page.locator('.le .top').innerText()).includes(`总时长 ${(nAi * 5).toFixed(1)}`), await page.locator('.le .top').innerText())

  await page.locator(T('tab-text')).click()
  await page.getByRole('button', { name: '添加文字' }).click()
  await page.waitForTimeout(800)
  ok('添加文字后文字轨有 1 条', (await count(page, 'tl-text-clip')) === 1)
  ok('添加后自动选中，参数面板显示文字', /文字（1）/.test(await page.locator('.le .right').innerText()))
  await page.locator('.le .right textarea').first().fill('ztec 测试文字')
  await page.waitForTimeout(600)
  const overlay = await page.locator(T('overlay-text')).allInnerTexts()
  ok('预览叠加层显示修改后的文字', overlay.some(s => s.includes('ztec 测试文字')), overlay.join('|'))
  await snap(page, 'editor-text')

  await page.locator(T('tab-effect')).click()
  await page.getByRole('button', { name: '添加模糊区域' }).click()
  await page.waitForTimeout(500)
  ok('添加模糊后模糊轨有 1 条', (await count(page, 'tl-mosaic-clip')) === 1)

  await page.locator(T('tab-bgm')).click()
  await page.locator('.le .left .panel .item:visible').first().waitFor({ timeout: 15000 })
  ok('BGM 面板列出曲目', (await page.locator('.le .left .panel .item:visible').count()) >= 1)
  await page.locator('.le .left .panel .item:visible').first().locator('button.n-button').click()
  await page.waitForTimeout(800)
  ok('点「+」后 BGM 轨有 1 条', (await count(page, 'tl-bgm-clip')) === 1)

  await page.locator(T('tl-seam')).first().click()
  await page.waitForTimeout(400)
  ok('点接缝后自动切到转场面板', await page.locator(T('tab-transition')).evaluate(el => el.classList.contains('on')))
  await page.locator('.le .left .tr').first().click()
  await page.waitForTimeout(500)
  ok('选一种转场后接缝显示转场', (await page.locator(`${T('tl-seam')}.on`).count()) >= 1)
  ok('参数面板显示转场时长', /转场/.test(await page.locator('.le .right').innerText()))
  await snap(page, 'editor-full')

  // ------------------------------------------------------------ 导出
  log('[导出]')
  await page.locator(T('export')).click()
  await page.waitForSelector('.n-modal', { timeout: 5000 })
  const exportText = await page.locator('.n-modal').innerText()
  ok('导出弹窗显示分辨率、时长、片段统计', /输出分辨率/.test(exportText) && exportText.includes(`${(nAi * 5).toFixed(1)} 秒`) && exportText.includes(`${nAi} 段`), exportText.replace(/\s+/g, ' ').slice(0, 200))
  await snap(page, 'export-modal')
  await page.locator(T('export-confirm')).click()
  const submitted = await page.locator('.n-modal').getByText(/已提交，任务号/).waitFor({ timeout: 60000 }).then(() => true).catch(() => false)
  ok('导出提交成功并显示任务号', submitted, await page.locator('.n-modal').innerText().catch(() => ''))
  await snap(page, 'export-submitted')
  const submittedText = await page.locator('.n-modal').innerText().catch(() => '')
  const taskNo = submittedText.match(/任务号\s*(\S+?)[。.]/)?.[1]
  await page.getByRole('button', { name: '继续编辑' }).click()
  await page.waitForTimeout(500)

  // ------------------------------------------------------------ 确认入库
  log('[确认入库]')
  await gotoTab(page, '确认入库')
  await page.waitForSelector(T('confirm-storage'), { timeout: 15000 })
  await page.waitForTimeout(1000)
  await snap(page, 'confirm-list-rendering')
  const rowReady = async (re, timeout) => {
    const end = Date.now() + timeout
    while (Date.now() < end) {
      const row = page.locator('.n-data-table-tbody tr').filter({ hasText: taskNo ?? '' }).first()
      const t = await row.innerText().catch(() => '')
      if (t && re.test(t)) return t
      if (/导出失败|失败/.test(t) && !/失败/.test(String(re))) return `FAILED: ${t}`
      await page.waitForTimeout(2000)
    }
    return ''
  }
  ok('拿到导出任务号', !!taskNo, submittedText)
  const readyText = await rowReady(/待确认/, RENDER_WAIT_MS)
  ok('导出任务渲染完成，状态变为待确认', !!readyText && !readyText.startsWith('FAILED'), readyText)
  await snap(page, 'confirm-list-ready')

  await page.locator('.n-data-table-tbody tr').filter({ hasText: taskNo ?? '' }).first().getByRole('button', { name: '确认入库' }).click()
  await page.waitForSelector(T('confirm-dialog'), { timeout: 15000 })
  await page.waitForTimeout(800)
  ok('弹窗预览有成片 video', (await page.locator(`${T('confirm-dialog')} video`).count()) === 1)
  const prefill = await page.locator(`${T('material-name')} input`).inputValue()
  ok('素材名称预填且包含 ztec', /ztec/i.test(prefill), prefill)
  await snap(page, 'confirm-dialog')
  // 不选细分标签直接提交：应提示
  await page.locator(T('confirm-submit')).click()
  ok('没选细分标签时提示必选', await toast(page, /标签/, 5000))
  await page.locator('.n-modal .n-radio-button').first().click()
  await page.waitForTimeout(300)
  const tagged = await page.locator(`${T('material-name')} input`).inputValue()
  ok('选了细分标签后名称联动', tagged !== prefill && /ztec/i.test(tagged), `${prefill} -> ${tagged}`)
  await page.locator(T('confirm-submit')).click()
  ok('确认入库成功', await toast(page, /已确认入库/, 20000))
  await page.waitForTimeout(1500)
  await page.keyboard.press('Escape').catch(() => {})
  await page.waitForTimeout(500)
  const confirmedText = await rowReady(/已入库/, 20000)
  ok('列表里该任务状态为已入库', !!confirmedText, confirmedText)
  await snap(page, 'confirm-done')

  // 取消入库
  await page.locator('.n-data-table-tbody tr').filter({ hasText: taskNo ?? '' }).first().getByRole('button', { name: '查看' }).click()
  await page.waitForSelector(T('confirm-dialog'), { timeout: 15000 })
  await page.waitForTimeout(500)
  await page.locator(T('cancel-confirm')).click()
  await page.locator('.n-dialog').getByRole('button', { name: '取消入库' }).click()
  ok('取消入库成功', await toast(page, /已取消入库/, 15000))
  await page.waitForTimeout(800)
  ok('取消后弹窗里又可以确认入库', (await count(page, 'confirm-submit')) === 1)

  // 退回重做 → 回到轻加工并恢复时间线
  await page.locator(T('return-redo')).click()
  await page.locator('.n-dialog').getByRole('button', { name: '退回' }).click()
  await page.waitForTimeout(2500)
  const onEdit = await page.locator(T('light-editor')).isVisible()
  ok('退回重做后切回轻加工页签', onEdit)
  ok(`恢复了退回的时间线：${nAi} 段视频 + 文字 + BGM + 模糊`, (await count(page, 'tl-video-clip')) === nAi && (await count(page, 'tl-text-clip')) === 1 && (await count(page, 'tl-bgm-clip')) === 1 && (await count(page, 'tl-mosaic-clip')) === 1,
    `${await count(page, 'tl-video-clip')}/${await count(page, 'tl-text-clip')}/${await count(page, 'tl-bgm-clip')}/${await count(page, 'tl-mosaic-clip')}`)
  ok('恢复提示', await toast(page, /已恢复退回的时间线/, 5000))
  await snap(page, 'returned-restored')
  await gotoTab(page, '确认入库')
  await page.waitForTimeout(1500)
  const returnedText = await page.locator('.n-data-table-tbody tr').filter({ hasText: taskNo ?? '' }).first().innerText().catch(() => '')
  ok('原任务状态为已退回', /已退回/.test(returnedText), returnedText)

  // ------------------------------------------------------------ 画布 → 轻加工
  log('[画布导出到轻加工]')
  await gotoTab(page, 'AI制作')
  await page.waitForTimeout(1500)
  const resultNode = page.locator('.vue-flow__node').filter({ has: page.locator(T('result-video-badge')) }).filter({ hasNot: page.locator('.res-box .status') }).first()
  const nodes = await page.locator('.vue-flow__node').count()
  if (await resultNode.count()) {
    await resultNode.click({ position: { x: 20, y: 20 } })
    await page.waitForTimeout(500)
    ok('选中已生成的视频结果节点后按钮可用', await page.locator(T('export-to-edit')).isEnabled(), `nodes=${nodes}`)
    await snap(page, 'canvas-selected')
    await page.locator(T('export-to-edit')).click()
    await page.waitForTimeout(2500)
    ok('点「导出到轻加工」切到轻加工', await page.locator(T('light-editor')).isVisible())
    ok('画布选中的视频导入时间线（替换视频轨）', (await count(page, 'tl-video-clip')) === 1, await count(page, 'tl-video-clip'))
    await snap(page, 'canvas-exported-to-edit')
  } else {
    ok('画布里有带视频的结果节点可选', false, `nodes=${nodes}`)
  }

  // 页签切走后，快捷键不应该作用在轻加工上
  await gotoTab(page, 'AI制作')
  const before = await count(page, 'tl-video-clip')
  await page.keyboard.press('Delete')
  await page.keyboard.press('Control+z')
  await page.waitForTimeout(300)
  // 画布页签按 Delete 会对选中的节点弹出删除确认，这里取消掉
  if (await page.locator('.n-dialog').count()) await page.locator('.n-dialog').getByRole('button', { name: '取消' }).click()
  await page.waitForTimeout(300)
  await gotoTab(page, '轻加工')
  ok('在画布页签按 Delete / Ctrl+Z 不影响轻加工', (await count(page, 'tl-video-clip')) === before)

  // ------------------------------------------------------------ 画布「AI 写前贴」抽屉（模型生成由 aivideo-api-test 覆盖，这里只测入口与校验）
  log('[画布 AI 写前贴]')
  await gotoTab(page, 'AI制作')
  await page.locator(T('ai-preroll')).click()
  await page.waitForSelector('.n-drawer', { timeout: 5000 })
  await page.waitForTimeout(600)
  const drawerText = await page.locator('.n-drawer').innerText()
  ok('抽屉打开，短剧信息预填剧名', /AI 写前贴/.test(drawerText) && (await page.locator('.n-drawer textarea').first().inputValue()).includes('闪婚总裁的替身新娘'))
  await snap(page, 'preroll-drawer')
  await page.locator(T('preroll-generate')).click()
  ok('没填参考前贴时提示', await toast(page, /参考前贴/, 5000))
  if (process.env.WITH_LLM === '1') {
    // 真实模型：生成候选（约 3~8 分钟）→ 加到画布
    await page.locator('.n-drawer textarea').nth(1).fill('她替姐姐嫁进豪门，所有人都在等她出丑。')
    const before = await page.locator('.vue-flow__node').count()
    await page.locator(T('preroll-generate')).click()
    const got = await page.locator('.n-drawer .cand').first().waitFor({ timeout: 900000 }).then(() => true).catch(() => false)
    ok('真实模型生成出前贴候选', got)
    if (got) {
      await snap(page, 'preroll-candidates')
      await page.locator('.n-drawer .cand').first().getByRole('button', { name: '加到画布' }).click()
      await page.waitForTimeout(2500)
      ok('候选加到画布后新增一个文案节点', (await page.locator('.vue-flow__node').count()) === before + 1, `${before} -> ${await page.locator('.vue-flow__node').count()}`)
    }
  }
  await page.keyboard.press('Escape')
  await page.waitForTimeout(400)

  // ------------------------------------------------------------ 项目列表页
  log('[任务列表页]')
  await page.goto(`${BASE}/recreate`)
  await page.waitForSelector('.n-tabs', { timeout: 20000 })
  await page.locator('.tabbar .n-tabs-tab').filter({ hasText: '确认入库' }).first().click()
  await page.waitForSelector(T('confirm-storage'), { timeout: 15000 })
  await page.waitForTimeout(1200)
  await snap(page, 'list-confirm')
  ok('项目列表页「确认入库」页签显示本人导出任务', (await page.locator('.n-data-table-tbody tr').count()) >= 1)
  ok('该页签带筛选与批量下载', (await page.getByRole('button', { name: /批量下载/ }).count()) === 1 && (await page.getByPlaceholder('短剧名称').count()) === 1)
  await page.locator('.tabbar .n-tabs-tab').filter({ hasText: '任务列表' }).first().click()
  await page.waitForTimeout(500)
  ok('切回任务列表，看得到本人的项目卡片', (await page.getByText('替身新娘-前贴二创').count()) >= 1)

  ok('没有 5xx / 页面异常 / 控制台报错', consoleErrors.length === 0, consoleErrors.slice(0, 5).join(' || '))
  if (consoleErrors.length) log(consoleErrors.map(e => '    ' + e).join('\n'))
} catch (e) {
  failed++
  log(`✗ 脚本异常 ${e instanceof Error ? e.stack : e}`)
} finally {
  log(`\n通过 ${passed}，失败 ${failed}`)
  await browser.close()
}
process.exit(failed ? 1 : 0)
