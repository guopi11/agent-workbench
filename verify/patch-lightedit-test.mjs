// 一次性：把 lightedit-ui-test.mjs 适配到新的工作台页签（任务列表 / AI制作 / 轻加工 / 确认入库）
import { readFileSync, writeFileSync } from 'node:fs'
const f = new URL('./lightedit-ui-test.mjs', import.meta.url)
let s = readFileSync(f, 'utf8')
const rep = (from, to, all = false) => {
  if (!s.includes(from)) throw new Error(`没找到：${from}`)
  s = all ? s.split(from).join(to) : s.replace(from, to)
}
rep("ok('项目页有 AI 制作 / 轻加工 / 确认入库 三个页签', ['AI 制作', '轻加工', '确认入库'].every(t => tabs.includes(t)), tabs.join('|'))",
  "ok('工作台有 任务列表 / AI制作 / 轻加工 / 确认入库 四个页签，/recreate/1 跳到 ?projectId=1', ['任务列表', 'AI制作', '轻加工', '确认入库'].every(t => tabs.includes(t)) && /projectId=1/.test(page.url()), `${tabs.join('|')} ${page.url()}`)")
rep("ok('没选结果节点时「导出到轻加工」按钮不可点', await page.locator(T('export-to-edit')).isDisabled().catch(() => false))",
  "ok('没选节点时不出现多选条和「导出到轻加工」', (await count(page, 'export-to-edit')) === 0 && (await count(page, 'selection-bar')) === 0)")
rep("gotoTab(page, 'AI 制作')", "gotoTab(page, 'AI制作')", true)
rep("page.locator('.result .status')", "page.locator('.res-box .status')")
rep("await page.keyboard.press('Delete')\n  await page.keyboard.press('Control+z')\n  await page.waitForTimeout(300)",
  "await page.keyboard.press('Delete')\n  await page.keyboard.press('Control+z')\n  await page.waitForTimeout(300)\n  // 画布页签按 Delete 会对选中的节点弹出删除确认，这里取消掉\n  if (await page.locator('.n-dialog').count()) await page.locator('.n-dialog').getByRole('button', { name: '取消' }).click()\n  await page.waitForTimeout(300)")
rep("{ hasText: '项目列表' }", "{ hasText: '任务列表' }")
rep("ok('切回项目列表',", "ok('切回任务列表，看得到本人的项目卡片',")
rep("[项目列表页]", "[任务列表页]")
writeFileSync(f, s)
console.log('patched')
