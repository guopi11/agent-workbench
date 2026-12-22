/**
 * 冒烟测试之外的链路：确认卡（批准 / 拒绝）、问题卡、助手提交生成、停止运行、对比归因、知识库、
 * 服务端保存的回答不含规划文字、前端页面可加载。用法：npx tsx scripts/e2e-extra.ts
 */
const BASE = process.env.BASE_URL ?? 'http://localhost:3000'
let failed = 0
const ok = (name: string, cond: unknown, detail?: unknown) => {
  if (cond) console.log(`  ✓ ${name}`)
  else { failed++; console.log(`  ✗ ${name}`, detail === undefined ? '' : JSON.stringify(detail).slice(0, 600)) }
}

async function session(username: string) {
  const r = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password: 'Agent@123' }) })
  if (r.status !== 200) throw new Error(`登录 ${username} 失败：HTTP ${r.status}${r.status === 429 ? '（登录限流，请 1 分钟后重试）' : ''}`)
  const cookie = r.headers.get('set-cookie')!.split(';')[0]!
  return async (path: string, json?: unknown, method?: string) => {
    const res = await fetch(`${BASE}${path}`, { method: method ?? (json !== undefined ? 'POST' : 'GET'), headers: { Cookie: cookie, ...(json !== undefined ? { 'Content-Type': 'application/json' } : {}) }, body: json !== undefined ? JSON.stringify(json) : undefined })
    const text = await res.text()
    let body: any = text
    try { body = JSON.parse(text) } catch { /* sse */ }
    return { status: res.status, body, text }
  }
}
const frames = (text: string) => text.split('\n\n').map(f => f.split('\n').find(l => l.startsWith('data: '))?.slice(6)).filter(Boolean).map(d => JSON.parse(d!))

async function main() {
  console.log('[数据分析助手]')
  const ops = await session('ops')
  const why = frames((await ops('/api/ai/agent/chat', { message: '重生之复仇千金昨天为什么下滑？' })).text)
  const card = why.find(f => f.type === 'dataCard')?.dataCard
  ok('归因：调用 compareByPeriod', why.some(f => f.type === 'step' && f.tool === 'compareByPeriod'), why.map(f => f.type))
  ok('归因：数据卡片为加工结果，可预览', card && (await ops('/api/ai/preview/data', { previewToken: card.previewToken })).body.rows?.length > 0)
  const top = card?.rows?.[0]
  console.log(`    变化最大：${top?.object} 消耗变化 ${top?.spendDelta}`)
  const done = why.find(f => f.type === 'done')
  const hist = await ops(`/api/ai/agent/conversation/${done.conversationId}`)
  const saved = hist.body.messages.at(-1)
  ok('保存的回答不含规划文字', saved.role === 'assistant' && saved.content.startsWith('**结论**'), saved.content.slice(0, 60))
  ok('历史卡片可重新签发预览（加工卡片给出明确提示）', [200, 422].includes((await ops('/api/ai/preview/by-message', { messageId: saved.id, idx: 0 })).status))

  const kb = frames((await ops('/api/ai/agent/chat', { message: '素材上传报 40002 怎么办' })).text)
  ok('知识库：调用 searchKnowledgeBase', kb.some(f => f.type === 'step' && f.tool === 'searchKnowledgeBase'))
  ok('知识库：回答引用文档', kb.filter(f => f.type === 'token').map(f => f.content).join('').includes('40002'))

  const ref = await ops('/api/ai/agent/followup/refresh', { messageId: done.messageId })
  ok('追问换一换', ref.status === 200 && ref.body.followUps.length >= 2, ref.body)

  console.log('\n[创作助手]')
  const d = await session('designer')
  const project = (await d('/api/recreate/projects')).body.find((p: any) => p.name.startsWith('替身新娘'))
  const fresh = await d('/api/recreate/assistant/threads/new', { projectId: project.id })
  const threadId = fresh.body.thread.threadId
  const runAndWait = async (content: string) => {
    const run = await d(`/api/recreate/assistant/threads/${threadId}/runs`, { clientMessageId: crypto.randomUUID(), content, mentions: [] })
    if (run.status !== 200) return { run, events: [] as any[] }
    const ev = await d(`/api/recreate/assistant/runs/${run.body.runId}/events?after=0`)
    return { run, events: frames(ev.text) }
  }

  // 确认卡：拒绝
  let r = await runAndWait('把未连线的素材组删掉')
  let interaction = r.events.find(e => e.type === 'CUSTOM' && e.name === 'interaction')?.value
  ok('删除操作弹出确认卡', interaction?.type === 'confirm', r.events.map(e => e.type))
  ok('确认卡带影响对象预览', interaction?.items?.[0]?.payload?.preview?.targets?.[0]?.nodeId === 'mat_seed2', interaction?.items?.[0]?.payload)
  ok('运行状态 awaiting_confirm', (await d(`/api/recreate/assistant/runs/${r.run.body.runId}`)).body.status === 'awaiting_confirm')
  const snap = await d(`/api/recreate/assistant/threads/current?projectId=${project.id}`)
  ok('快照恢复待处理卡片', snap.body.pendingInteraction?.interactionId === interaction?.interactionId)
  let sub = await d(`/api/recreate/assistant/interactions/${interaction.interactionId}/submit`, { expectedRevision: interaction.revision, decisions: [{ toolCallId: interaction.items[0].toolCallId, approved: false }] })
  ok('提交拒绝', sub.status === 200, sub.body)
  let ev = frames((await d(`/api/recreate/assistant/runs/${sub.body.runId}/events?after=0`)).text)
  ok('拒绝后工具状态为 rejected', ev.some(e => e.type === 'TOOL_CALL_RESULT' && e.status === 'rejected'), ev.map(e => e.type))
  let canvas = (await d(`/api/recreate/projects/${project.id}`)).body.canvas
  ok('拒绝后素材组仍在', canvas.production.unboundMaterials.some((m: any) => m.materialNodeId === 'mat_seed2'))
  ok('重复提交同一卡片被拒绝', (await d(`/api/recreate/assistant/interactions/${interaction.interactionId}/submit`, { expectedRevision: interaction.revision, decisions: [{ toolCallId: interaction.items[0].toolCallId, approved: true }] })).status === 409)

  // 确认卡：批准
  r = await runAndWait('把未连线的素材组删掉')
  interaction = r.events.find(e => e.type === 'CUSTOM' && e.name === 'interaction')?.value
  sub = await d(`/api/recreate/assistant/interactions/${interaction.interactionId}/submit`, { expectedRevision: interaction.revision, decisions: [{ toolCallId: interaction.items[0].toolCallId, approved: true }] })
  ev = frames((await d(`/api/recreate/assistant/runs/${sub.body.runId}/events?after=0`)).text)
  ok('批准后执行删除并通知画布', ev.some(e => e.type === 'CUSTOM' && e.name === 'canvas.applied'), ev.map(e => e.name ?? e.type))
  canvas = (await d(`/api/recreate/projects/${project.id}`)).body.canvas
  ok('素材组已删除', !canvas.production.unboundMaterials.some((m: any) => m.materialNodeId === 'mat_seed2'))

  // 问题卡
  r = await runAndWait('先问我几个问题再做')
  interaction = r.events.find(e => e.type === 'CUSTOM' && e.name === 'interaction')?.value
  ok('问题卡', interaction?.type === 'ask_user', r.events.map(e => e.type))
  sub = await d(`/api/recreate/assistant/interactions/${interaction.interactionId}/submit`, { expectedRevision: interaction.revision, decisions: [{ toolCallId: interaction.items[0].toolCallId, answers: { mood: { values: ['sweet'] } } }] })
  ev = frames((await d(`/api/recreate/assistant/runs/${sub.body.runId}/events?after=0`)).text)
  const reply = ev.filter(e => e.type === 'TEXT_MESSAGE_CONTENT').map(e => e.delta).join('')
  ok('助手拿到了用户的回答', reply.includes('sweet'), reply)

  // 有待处理卡片时直接发新消息：卡片作废，对话继续
  r = await runAndWait('先问我几个问题再做')
  const stale = r.events.find(e => e.type === 'CUSTOM' && e.name === 'interaction')?.value
  r = await runAndWait('现在画布上有什么')
  ok('未处理卡片时可继续对话', r.events.some(e => e.type === 'RUN_FINISHED' && e.status === 'completed'), { run: r.run.body, events: r.events.map(e => e.type) })
  // 紧接着再发一条：验证 RUN_FINISHED 之后会话锁已释放
  const next = await d(`/api/recreate/assistant/threads/${threadId}/runs`, { clientMessageId: crypto.randomUUID(), content: '画布上有什么', mentions: [] })
  ok('运行结束后可立即发下一条', next.status === 200, next.body)
  if (next.body.runId) await d(`/api/recreate/assistant/runs/${next.body.runId}/events?after=0`)
  ok('旧卡片已作废', (await d(`/api/recreate/assistant/interactions/${stale.interactionId}/submit`, { expectedRevision: stale.revision, decisions: [{ toolCallId: stale.items[0].toolCallId, answers: {} }] })).status === 409)

  // 助手提交生成
  const before = (await d('/api/recreate/points')).body.points
  r = await runAndWait('帮我生成一张图')
  const task = r.events.find(e => e.type === 'CUSTOM' && e.name === 'generation.submitted')?.value
  ok('助手提交生成并下发任务卡', !!task?.taskId, r.events.map(e => e.name ?? e.type))
  ok('助手生成同样扣积分', (await d('/api/recreate/points')).body.points === before - 10)
  const t = await d(`/api/recreate/generate/tasks/${task.taskId}`)
  ok('任务来源记为创作助手', t.body.source === 2)

  // 停止运行
  const run = await d(`/api/recreate/assistant/threads/${threadId}/runs`, { clientMessageId: crypto.randomUUID(), content: '画布上有什么', mentions: [] })
  await d(`/api/recreate/assistant/runs/${run.body.runId}/cancel`, {})
  await frames((await d(`/api/recreate/assistant/runs/${run.body.runId}/events?after=0`)).text)
  const st = (await d(`/api/recreate/assistant/runs/${run.body.runId}`)).body.status
  ok('停止后运行结束', ['cancelled', 'completed'].includes(st), st)

  // 同一 clientMessageId 幂等
  const cid = crypto.randomUUID()
  const a = await d(`/api/recreate/assistant/threads/${threadId}/runs`, { clientMessageId: cid, content: '画布上有什么', mentions: [] })
  const b = await d(`/api/recreate/assistant/threads/${threadId}/runs`, { clientMessageId: cid, content: '画布上有什么', mentions: [] })
  ok('同一 clientMessageId 返回同一运行', !!a.body.runId && a.body.runId === b.body.runId, [a.body, b.body])
  await d(`/api/recreate/assistant/runs/${a.body.runId}/events?after=0`)
  ok('断线续传：after=末尾时返回 204', (await d(`/api/recreate/assistant/runs/${a.body.runId}/events?after=9999`)).status === 204)

  console.log('\n[参数校验]')
  ok('非法项目 ID 返回 400', (await d('/api/recreate/projects/undefined')).status === 400)
  ok('非法 projectId 查询参数返回 400', (await d('/api/recreate/assistant/threads/current?projectId=abc')).status === 400)
  ok('非法会话 ID 返回 400', (await ops('/api/ai/agent/conversation/-1')).status === 400)

  console.log('\n[前端页面]')
  for (const path of ['/', '/login', '/copilot', '/recreate', `/recreate/${project.id}`]) {
    const res = await fetch(`${BASE}${path}`)
    const html = await res.text()
    ok(`页面 ${path}`, res.status === 200 && html.includes('<div id="__nuxt"'), res.status)
  }
  const html = await (await fetch(`${BASE}/copilot`)).text()
  const js = html.match(/src="(\/_nuxt\/[^"]+\.js)"/)?.[1]
  ok('前端脚本可加载', js && (await fetch(`${BASE}${js}`)).status === 200, js)
  ok('mock 图片', (await fetch(`${BASE}/mock-media/abc.svg?kind=image&label=x`)).headers.get('content-type')?.includes('svg'))

  console.log(failed ? `\n失败 ${failed} 项` : '\n全部通过')
  process.exit(failed ? 1 : 0)
}
main().catch(e => { console.error(e); process.exit(1) })
