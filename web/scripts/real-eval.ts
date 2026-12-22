/**
 * 真实模型评测：两个助手各跑一组典型问题，检查「调了哪些工具、参数是否正确、回答与数据库是否一致」，
 * 并记录耗时与 grounding 审计结果。用法：npx tsx scripts/real-eval.ts（需先重置种子数据）
 */
import 'dotenv/config'
import pg from 'pg'

const BASE = process.env.BASE_URL ?? 'http://localhost:3000'
const db = new pg.Client({ connectionString: process.env.DATABASE_URL })
let pass = 0
let total = 0
const results: string[] = []
const check = (name: string, cond: boolean, detail = '') => { total++; if (cond) pass++; results.push(`    ${cond ? '✓' : '✗'} ${name}${cond || !detail ? '' : ' —— ' + detail}`) }

async function session(username: string) {
  const r = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password: 'Agent@123' }) })
  if (r.status !== 200) throw new Error(`登录 ${username} 失败 ${r.status}`)
  const cookie = r.headers.get('set-cookie')!.split(';')[0]!
  return async (path: string, json?: unknown) => {
    const res = await fetch(`${BASE}${path}`, { method: json !== undefined ? 'POST' : 'GET', headers: { Cookie: cookie, ...(json !== undefined ? { 'Content-Type': 'application/json' } : {}) }, body: json !== undefined ? JSON.stringify(json) : undefined })
    const text = await res.text()
    let body: any = text
    try { body = JSON.parse(text) } catch { /* sse */ }
    return { status: res.status, body, text }
  }
}
const frames = (text: string) => text.split('\n\n').map(f => f.split('\n').find(l => l.startsWith('data: '))?.slice(6)).filter(Boolean).map(d => JSON.parse(d!))

/** 数据分析助手的一个用例：返回工具序列、工具参数、回答、卡片 */
async function ask(s: Awaited<ReturnType<typeof session>>, question: string) {
  const t0 = Date.now()
  const fs = frames((await s('/api/ai/agent/chat', { message: question })).text)
  const steps = fs.filter(f => f.type === 'step').map(f => ({ tool: f.tool as string, args: f.args }))
  const done = fs.find(f => f.type === 'done')
  const hist = done ? (await s(`/api/ai/agent/conversation/${done.conversationId}`)).body.messages : []
  const answer: string = hist.at(-1)?.content ?? ''
  const audit = done ? (await db.query('SELECT "groundingIssues", status FROM "AiRunAudit" WHERE "conversationId" = $1 ORDER BY "createdAt" DESC LIMIT 1', [done.conversationId])).rows[0] : null
  return { steps, tools: steps.map(s => s.tool), answer, cards: fs.filter(f => f.type === 'dataCard').map(f => f.dataCard), seconds: (Date.now() - t0) / 1000, error: fs.find(f => f.type === 'error')?.message, grounding: audit?.groundingIssues ?? [] }
}

function header(q: string, r: { tools: string[]; seconds: number; answer: string; grounding: unknown[]; error?: string }) {
  results.push(`\n  「${q}」 ${r.seconds.toFixed(1)}s 工具：${r.tools.join(' → ') || '无'}${r.error ? ` 错误：${r.error}` : ''}`)
  results.push(`    回答：${r.answer.replace(/\s+/g, ' ').slice(0, 220)}`)
  if (r.grounding?.length) results.push(`    grounding 疑点：${JSON.stringify(r.grounding).slice(0, 200)}`)
}

async function main() {
  await db.connect()
  const yday = (await db.query(`SELECT to_char(current_date - 1, 'YYYY-MM-DD') AS d`)).rows[0].d
  const truthTop = (await db.query(`SELECT d.name, SUM(r.spend)::float8 AS spend FROM "AdDailyReport" r JOIN "Drama" d ON d.id = r."dramaId" WHERE r."statDate" = $1 GROUP BY d.name ORDER BY spend DESC LIMIT 5`, [yday])).rows
  const ops = await session('ops')
  const zzj = await session('zzj')

  results.push('[数据分析助手]')
  let r = await ask(ops, '昨天消耗前 5 的短剧，带 ROI')
  header('昨天消耗前 5 的短剧，带 ROI', r)
  check('调用 queryReportData', r.tools.includes('queryReportData'), r.tools.join(','))
  check('回答提到真实的第一名', r.answer.includes(truthTop[0].name), `真实第一名：${truthTop[0].name}`)
  check('回答没有虚构的剧名', !/《(复仇女王|甜宠总裁|豪门千金|逆袭王妃)》/.test(r.answer))
  check('下发数据卡片', r.cards.length > 0)

  r = await ask(ops, '重生之复仇千金昨天为什么下滑？')
  header('重生之复仇千金昨天为什么下滑？', r)
  check('先解析剧名', r.tools[0] === 'lookupDictionary', r.tools.join(','))
  check('用完全同名的剧继续分析（不再反问）', r.tools.some(t => ['compareByPeriod', 'getTrend', 'queryReportData', 'compareByDimensions'].includes(t)), r.tools.join(','))
  const usedCode = r.steps.slice(1).some(s => JSON.stringify(s.args ?? {}).includes('861010'))
  check('取数参数带上了剧码 861010', usedCode, JSON.stringify(r.steps.slice(1).map(s => s.args)).slice(0, 200))

  r = await ask(ops, '本周总消耗和整体 ROI 是多少')
  header('本周总消耗和整体 ROI 是多少', r)
  check('调用 getSummary 或 queryReportData', r.tools.some(t => ['getSummary', 'queryReportData'].includes(t)), r.tools.join(','))
  const today = new Date().toISOString().slice(0, 10)
  check('「本周」的日期范围不只是今天', !r.steps.some(s => JSON.stringify(s.args ?? {}).includes(`"dateFrom":"${today}"`)), JSON.stringify(r.steps.map(s => s.args)).slice(0, 160))
  check('回答里的数字都能在工具结果中找到（grounding 无疑点）', !(r.grounding as unknown[]).length)

  r = await ask(zzj, '我近 7 天的 ROI 在组里算高还是低？')
  header('（zzj）我近 7 天的 ROI 在组里算高还是低？', r)
  // 系统提示里的用户画像本身带有近 7 天个人 ROI 和同组 ROI（与 profile.ts 同口径），直接引用画像也算答对
  const prof = (await db.query(
    `SELECT SUM(r.spend) FILTER (WHERE u.username = 'zzj')::float8 AS ms, SUM(r.revenue) FILTER (WHERE u.username = 'zzj')::float8 AS mr,
            SUM(r.spend)::float8 AS gs, SUM(r.revenue)::float8 AS gr
       FROM "AdDailyReport" r JOIN "User" u ON u.id = r."optimizerId"
      WHERE u."groupId" = (SELECT "groupId" FROM "User" WHERE username = 'zzj')
        AND r."statDate" BETWEEN current_date - 7 AND current_date - 1`)).rows[0]
  const myRoi = (prof.mr / prof.ms).toFixed(2)
  const groupRoi = (prof.gr / prof.gs).toFixed(2)
  const usedDataTool = r.tools.some(t => ['queryReportData', 'getSummary', 'compareByDimensions'].includes(t))
  const quotedProfile = r.answer.includes(myRoi) && r.answer.includes(groupRoi)
  check('取数工具或用户画像给出真实的个人与同组 ROI', usedDataTool || quotedProfile, `工具：${r.tools.join(',') || '无'}；真实值 ${myRoi} / ${groupRoi}`)

  r = await ask(ops, '诊断一下昨天各短剧，哪些该关停哪些该加量')
  header('诊断一下昨天各短剧，哪些该关停哪些该加量', r)
  check('调用 diagnoseByRules', r.tools.includes('diagnoseByRules'), r.tools.join(','))
  const verdict = r.cards.find(c => c.columns?.some((x: any) => x.key === 'action'))
  const actions = new Set((verdict?.rows ?? []).map((x: any) => x.action))
  check('诊断用平台口径（结论不是全部关停）', actions.size >= 2, [...actions].join(','))

  r = await ask(ops, '预测一下 864200 这部新剧的投放表现')
  header('预测一下 864200 这部新剧的投放表现', r)
  check('调用 predictDramaPerformance', r.tools.includes('predictDramaPerformance'), r.tools.join(','))
  check('样本不足时给出扩大范围后的参考区间', /区间|~|至|-\s?\$?\d/.test(r.answer) && !/无法预测/.test(r.answer), r.answer.slice(0, 100))

  r = await ask(ops, '素材上传报 40002 怎么办')
  header('素材上传报 40002 怎么办', r)
  check('调用 searchKnowledgeBase', r.tools.includes('searchKnowledgeBase'), r.tools.join(','))
  check('回答包含知识库里的处理办法（码率/转码）', /码率|转码/.test(r.answer))

  r = await ask(ops, '你好，你能做什么？')
  header('你好，你能做什么？', r)
  check('闲聊不调用工具', r.tools.length === 0 || r.tools.every(t => t === 'guard'), r.tools.join(','))

  // ------------------------------------------------------------ 创作助手
  results.push('\n[创作助手]')
  const d = await session('designer')
  const project = (await d('/api/recreate/projects')).body.find((p: any) => p.name.startsWith('替身新娘'))
  const threadId = (await d('/api/recreate/assistant/threads/new', { projectId: project.id })).body.thread.threadId
  const run = async (content: string) => {
    const t0 = Date.now()
    const created = await d(`/api/recreate/assistant/threads/${threadId}/runs`, { clientMessageId: crypto.randomUUID(), content, mentions: [] })
    const ev = frames((await d(`/api/recreate/assistant/runs/${created.body.runId}/events?after=0`)).text)
    const calls = ev.filter(e => e.type === 'TOOL_CALL_START').map(e => e.toolCallName)
    const args = ev.filter(e => e.type === 'TOOL_CALL_ARGS').map(e => e.delta)
    const text = ev.filter(e => e.type === 'TEXT_MESSAGE_CONTENT').map(e => e.delta).join('')
    const interaction = ev.find(e => e.type === 'CUSTOM' && e.name === 'interaction')?.value
    results.push(`\n  「${content}」 ${((Date.now() - t0) / 1000).toFixed(1)}s 工具：${calls.join(' → ') || '无'}${interaction ? `（${interaction.type} 卡片）` : ''}`)
    results.push(`    回答：${text.replace(/\s+/g, ' ').slice(0, 220)}`)
    return { calls, args, text, interaction }
  }
  const canvas = async () => (await d(`/api/recreate/projects/${project.id}`)).body.canvas.production

  let a = await run('读一下画布，现在有几个素材组？')
  check('调用 get_canvas_overview', a.calls.includes('get_canvas_overview'), a.calls.join(','))
  check('回答素材组数量正确（2 个）', /2\s*个|两个/.test(a.text), a.text.slice(0, 80))

  a = await run('根据剧情写 2 条前贴文案放到画布上')
  const copies = (await canvas()).copies.length
  check('调用 create_copy', a.calls.includes('create_copy'), a.calls.join(','))
  check('画布上新增了 2 条文案（原有 1 条）', copies >= 3, `现在 ${copies} 条`)
  const contents = (await canvas()).copies.slice(1).map((c: any) => c.content)
  check('多条文案内容互不相同', new Set(contents).size === contents.length, contents.join(' | ').slice(0, 160))
  const copyWrites = a.calls.filter(c => c === 'create_copy' || c === 'update_copy').length
  check('没有反复改写（写文案工具调用不超过 4 次）', copyWrites <= 4, `${copyWrites} 次：${a.calls.join(',')}`)

  a = await run('把「素材组2」删掉')
  check('调用 delete_nodes 并弹出确认卡', a.interaction?.type === 'confirm', `工具：${a.calls.join(',')} 回答：${a.text.slice(0, 80)}`)
  if (a.interaction) {
    const target = JSON.stringify(a.interaction.items?.[0]?.payload)
    check('确认卡指向 mat_seed2', target.includes('mat_seed2'), target.slice(0, 200))
    await d(`/api/recreate/assistant/interactions/${a.interaction.interactionId}/submit`, { expectedRevision: a.interaction.revision, decisions: [{ toolCallId: a.interaction.items[0].toolCallId, approved: false }] }).then(async sub => {
      const ev = frames((await d(`/api/recreate/assistant/runs/${sub.body.runId}/events?after=0`)).text)
      results.push(`    拒绝后回答：${ev.filter(e => e.type === 'TEXT_MESSAGE_CONTENT').map(e => e.delta).join('').slice(0, 120)}`)
    })
  }

  a = await run('给素材组1新建一个图片草稿，写一段婚礼对峙场景的生图提示词，先不要生成')
  const drafts = (await canvas()).copies.flatMap((c: any) => c.materialNextNodes).find((m: any) => m.materialNodeId === 'mat_seed1')?.drafts ?? []
  check('调用 create_draft', a.calls.includes('create_draft'), a.calls.join(','))
  check('草稿挂在素材组1下且有提示词', drafts.length >= 2 && drafts.some((x: any) => x.promptSource === 'agent' && (x.prompt ?? '').length > 20), `素材组1 草稿数 ${drafts.length}`)
  check('没有擅自提交生成（不扣积分）', !a.calls.includes('submit_generation'))

  await db.end()
  console.log(results.join('\n'))
  console.log(`\n通过 ${pass}/${total}`)
}
main().catch(e => { console.error(e); process.exit(1) })
