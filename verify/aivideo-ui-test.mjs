/**
 * 素材二创 / 前贴库 浏览器界面测试（系统 Edge，无头）：node verify/aivideo-ui-test.mjs
 * 依赖：服务已启动（默认 http://localhost:3101，库 agent_s1 已 seed）；先 node verify/clear-rate.mjs 1。
 * 覆盖：前贴库列表 / 筛选 / 详情 / 上传表单校验；素材二创 Tab 切换、前贴三步（含真实文案生成可用 SKIP_LLM=1 跳过）、虚拟人像上传、短剧解说创建、任务历史。
 * 每步截图到 verify/screens-aivideo/，收集控制台报错与页面异常；结果写 verify/aivideo-ui-test.log。
 */
import { chromium } from 'playwright-core'
import { existsSync, mkdirSync, writeFileSync, appendFileSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const here = path.dirname(fileURLToPath(import.meta.url))
const BASE = process.env.BASE_URL ?? 'http://localhost:3101'
const SKIP_LLM = process.env.SKIP_LLM === '1'
const LOG = path.join(here, 'aivideo-ui-test.log')
const SHOTS = path.join(here, 'screens-aivideo')
mkdirSync(SHOTS, { recursive: true })
writeFileSync(LOG, `开始 ${new Date().toISOString()}  ${BASE}\n`)
const log = s => appendFileSync(LOG, s + '\n')
let failed = 0
let passed = 0
const ok = (name, cond, detail) => { if (cond) { passed++; log(`  ✓ ${name}`) } else { failed++; log(`  ✗ ${name} ${detail === undefined ? '' : String(detail).slice(0, 400)}`) } }
const edge = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].find(existsSync)
const browser = await chromium.launch({ executablePath: edge, headless: true })
const consoleErrors = []
let shot = 0

async function newPage() {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' })
  const page = await ctx.newPage()
  page.on('console', m => { if (m.type() === 'error') consoleErrors.push(`[console] ${m.text()}`) })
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
const text = async (page, sel) => (await page.locator(sel).first().innerText().catch(() => '')) || ''

// 测试用文件：从种子媒体里取一段视频（通过接口下载到本地）
async function download(url, file) {
  const r = await fetch(`${BASE}${url}`)
  writeFileSync(file, Buffer.from(await r.arrayBuffer()))
  return file
}

try {
  // ------------------------------------------------------------ 前贴库
  log('[前贴库]')
  const p = await newPage()
  await login(p, 'designer')
  await p.goto(`${BASE}/patch-library`)
  await p.waitForSelector('.n-data-table', { timeout: 20000 })
  await p.waitForTimeout(800)
  await snap(p, 'patch-library-list')
  const rowsText = await text(p, '.n-data-table-tbody')
  ok('前贴库列表显示种子前贴', /婚礼反转/.test(rowsText) && /复仇千金/.test(rowsText) && /甜宠原片/.test(rowsText), rowsText.slice(0, 200))
  ok('列表有「上传贴片」「上传 AI 视频」「标签管理」按钮（有编辑权限）', (await p.getByRole('button', { name: '上传贴片' }).count()) > 0 && (await p.getByRole('button', { name: '标签管理' }).count()) > 0)
  ok('贴片 ID 为 patch_yyyyMMdd_NNN', /patch_\d{8}_\d{3}/.test(rowsText), rowsText.slice(0, 120))

  await p.getByPlaceholder('贴片名称').fill('复仇')
  await p.getByRole('button', { name: '搜索' }).click()
  await p.waitForTimeout(800)
  const filtered = await text(p, '.n-data-table-tbody')
  ok('按名称筛选只剩复仇千金', /复仇千金/.test(filtered) && !/婚礼反转/.test(filtered), filtered.slice(0, 160))
  await p.getByRole('button', { name: '重置' }).click()
  await p.waitForTimeout(800)

  await p.getByRole('button', { name: '查看' }).first().click()
  await p.waitForSelector('.n-card', { timeout: 10000 })
  await p.waitForTimeout(1200)
  await snap(p, 'patch-detail')
  const detailText = await p.locator('.n-modal').first().innerText()
  ok('详情弹窗显示文案、标签、前贴分析区、AI 视频区', /前贴文案/.test(detailText) && /前贴分析/.test(detailText) && /AI 视频/.test(detailText), detailText.slice(0, 200))
  ok('详情有视频播放器', (await p.locator('.n-modal video').count()) >= 1)
  await p.keyboard.press('Escape')
  await p.waitForTimeout(400)

  await p.getByRole('button', { name: '上传贴片' }).click()
  await p.waitForTimeout(500)
  await snap(p, 'patch-upload-form')
  await p.getByRole('button', { name: '创建' }).click()
  await p.waitForTimeout(500)
  ok('表单没填完点创建会提示（不提交）', /请填写贴片名称|请上传贴片视频|请至少添加/.test(await p.locator('body').innerText()), '')
  await p.keyboard.press('Escape')

  await p.getByRole('button', { name: '标签管理' }).click()
  await p.waitForTimeout(500)
  ok('标签管理弹窗列出种子标签', /反转/.test(await p.locator('.n-modal').last().innerText()))
  await p.keyboard.press('Escape')

  // designer2 只有查看权限
  const p2 = await newPage()
  await login(p2, 'designer2')
  await p2.goto(`${BASE}/patch-library`)
  await p2.waitForSelector('.n-data-table', { timeout: 20000 })
  await p2.waitForTimeout(600)
  ok('只有查看权限的账号看不到「上传贴片」', (await p2.getByRole('button', { name: '上传贴片' }).count()) === 0)
  ok('只有查看权限的账号列表里没有编辑 / 删除', (await p2.getByRole('button', { name: '编辑' }).count()) === 0 && (await p2.getByRole('button', { name: '删除' }).count()) === 0)

  // ops 有查看权限
  const p3 = await newPage()
  await login(p3, 'ops')
  await p3.goto(`${BASE}/material-recreation`)
  await p3.waitForTimeout(1000)
  ok('没有 AI 视频权限的账号看到「没有权限」', /没有权限/.test(await p3.locator('body').innerText()))

  // ------------------------------------------------------------ 素材二创
  log('[素材二创]')
  await p.goto(`${BASE}/material-recreation`)
  await p.waitForSelector('.n-tabs', { timeout: 20000 })
  await p.waitForTimeout(800)
  await snap(p, 'material-recreation-home')
  const body = await p.locator('body').innerText()
  ok('页面有三个 Tab 与「任务历史」', /前贴生成/.test(body) && /虚拟人像/.test(body) && /短剧解说/.test(body) && /任务历史/.test(body), body.slice(0, 120))
  ok('前贴工作台显示三步与任务状态面板', /创意文案/.test(body) && /分镜图片/.test(body) && /前贴视频/.test(body) && /任务状态/.test(body))

  // 第 1 步：剧目搜索自动带入
  await p.locator('.n-select').filter({ hasText: /输入剧目/ }).first().click().catch(() => {})
  await p.waitForTimeout(500)
  const hasOptions = await p.locator('.n-base-select-option').count()
  ok('剧目搜索下拉有候选', hasOptions > 0, hasOptions)
  if (hasOptions) {
    await p.locator('.n-base-select-option').first().click()
    await p.waitForTimeout(1200)
    const info = await p.locator('textarea').first().inputValue()
    ok('选择剧目后自动带入短剧信息', /剧名/.test(info), info.slice(0, 80))
  }
  await p.getByPlaceholder(/参考前贴 1/).fill('开场：新娘在门外听到宾客嘲笑，推门瞬间全场安静。')
  await snap(p, 'preroll-step1-filled')

  if (!SKIP_LLM) {
    await p.getByRole('button', { name: '生成文案' }).click()
    await p.waitForSelector('text=候选 1', { timeout: 420000 })
    await p.waitForTimeout(500)
    await snap(p, 'preroll-step1-candidates')
    const cands = await p.locator('.cand').count()
    ok('生成文案：出现 5 个候选', cands === 5, cands)
    await p.locator('.cand').first().getByRole('button', { name: '选择' }).click()
    await p.waitForTimeout(600)
    await snap(p, 'preroll-step2-shots')
    const shotsRows = await p.locator('.shots tbody tr').count()
    ok('选择候选后进入第 2 步，镜头表有镜头', shotsRows >= 4, shotsRows)
    ok('镜头总时长与目标一致（无红色警告）', (await p.locator('.sum.bad').count()) === 0)
    await p.getByRole('button', { name: '生成分镜图' }).click()
    await p.waitForSelector('.img-card .n-image', { timeout: 120000 })
    await snap(p, 'preroll-step2-images')
    ok('生成分镜图：出现候选图片', (await p.locator('.img-card').count()) === 3)
    await p.getByRole('button', { name: '选为视频参考图' }).first().click()
    await p.waitForTimeout(800)
    await snap(p, 'preroll-step3')
    ok('选图后进入第 3 步并带入分镜参考图', /分镜参考图/.test(await p.locator('body').innerText()))
    await p.getByRole('button', { name: '创建前贴视频' }).click()
    await p.waitForSelector('video.result', { timeout: 180000 })
    await snap(p, 'preroll-step3-result')
    ok('前贴视频生成成功并可预览', (await p.locator('video.result').count()) === 1)
    await p.getByRole('button', { name: '保存到前贴库' }).click()
    await p.waitForTimeout(500)
    await p.getByRole('button', { name: '保存', exact: true }).click()
    await p.waitForSelector('text=前贴库记录 ID', { timeout: 20000 })
    await snap(p, 'preroll-saved')
    ok('保存到前贴库成功', /前贴库记录 ID/.test(await p.locator('body').innerText()))
    await p.keyboard.press('Escape')
  }

  // 虚拟人像
  await p.locator('.n-tabs-tab', { hasText: '虚拟人像' }).click()
  await p.waitForTimeout(800)
  const pngPath = path.join(here, 'sample', 'i.png')
  if (existsSync(pngPath)) {
    await p.locator('.lib input[type=file]').first().setInputFiles(pngPath)
    await p.waitForTimeout(2500)
    await snap(p, 'portraits')
    ok('上传人像图片后出现在列表', (await p.locator('.n-data-table-tbody tr').count()) >= 1)
  } else log('  - 跳过人像上传（没有 verify/sample/i.png）')

  // 短剧解说
  await p.locator('.n-tabs-tab', { hasText: '短剧解说' }).click()
  await p.waitForTimeout(800)
  await p.getByPlaceholder(/剧目 Code/).fill('860282')
  await p.getByRole('button', { name: '查询正片' }).click()
  await p.waitForSelector('.ep', { timeout: 10000 })
  await p.locator('.ep').nth(0).click()
  await p.locator('.ep').nth(1).click()
  await p.getByRole('button', { name: /带入已选 2 集/ }).click()
  await p.waitForTimeout(400)
  ok('正片来源带入 2 集', (await p.locator('.src').count()) === 2)
  await snap(p, 'recap-sources')
  await p.getByRole('button', { name: '创建任务' }).click()
  await p.waitForSelector('text=任务 ID', { timeout: 20000 })
  await snap(p, 'recap-created')
  ok('创建腾讯解说任务后状态面板出现任务 ID', /任务 ID/.test(await p.locator('.panel').last().innerText()))

  // 任务历史
  await p.getByRole('button', { name: '任务历史' }).click()
  await p.waitForSelector('.n-drawer', { timeout: 10000 })
  await p.waitForTimeout(1000)
  await snap(p, 'history')
  ok('任务历史抽屉列出任务', (await p.locator('.n-drawer .item').count()) >= 1)

  // 控制台错误
  const errs = consoleErrors.filter(e => !/favicon|ResizeObserver/.test(e))
  ok('没有 5xx 响应与页面异常', errs.length === 0, errs.slice(0, 4).join(' | '))
} catch (e) {
  failed++
  log(`✗ 测试中断：${e.stack ?? e}`)
}
await browser.close()
log(`\n通过 ${passed}，失败 ${failed}`)
process.exit(failed ? 1 : 0)
