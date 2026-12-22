/**
 * 接口冒烟测试：npm run smoke（服务需已启动，默认 http://localhost:3000）
 * 覆盖：登录、健康检查、权限、数据分析助手（SSE + 预览 + 导出 + 反馈）、二创（画布操作、生成、越权）、创作助手（SSE）。
 * 依赖本地模型的两步（对话）可用 SKIP_LLM=1 跳过。
 */
const BASE = process.env.BASE_URL ?? 'http://localhost:3000'
const SKIP_LLM = process.env.SKIP_LLM === '1'
let failed = 0

function ok(name: string, cond: unknown, detail?: unknown) {
  if (cond) console.log(`  ✓ ${name}`)
  else { failed++; console.log(`  ✗ ${name}`, detail ?? '') }
}

async function login(username: string) {
  const r = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password: 'Agent@123' }) })
  const cookie = r.headers.get('set-cookie')?.split(';')[0] ?? ''
  // 登录接口限流 10 次/分钟/IP；被限流时直接报出原因，避免后面出现一串看不懂的 401
  if (r.status !== 200) throw new Error(`登录 ${username} 失败：HTTP ${r.status}${r.status === 429 ? '（登录限流，请 1 分钟后重试）' : ''}`)
  return { status: r.status, cookie }
}

function api(cookie: string) {
  return async (path: string, init: RequestInit & { json?: unknown } = {}) => {
    const r = await fetch(`${BASE}${path}`, {
      ...init,
      headers: { Cookie: cookie, ...(init.json !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(init.headers ?? {}) },
      body: init.json !== undefined ? JSON.stringify(init.json) : init.body
    })
    const text = await r.text()
    let body: any = text
    try { body = JSON.parse(text) } catch { /* SSE / CSV */ }
    return { status: r.status, body, text }
  }
}

function sseFrames(text: string) {
  return text.split('\n\n').map(f => f.split('\n').find(l => l.startsWith('data: '))?.slice(6)).filter(Boolean).map(d => { try { return JSON.parse(d!) } catch { return d } })
}

async function main() {
  console.log(`冒烟测试 ${BASE}`)

  console.log('\n[基础]')
  const health = await (await fetch(`${BASE}/api/health`)).json()
  ok('健康检查：数据库', health.db?.ok, health.db)
  ok('健康检查：Redis', health.redis?.ok, health.redis)
  ok('健康检查：本地模型', health.llm?.ok || SKIP_LLM, health.llm)
  ok('错误密码被拒绝', (await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'zzj', password: 'wrong' }) })).status === 401)
  ok('未登录访问被拒绝', (await fetch(`${BASE}/api/ai/agent/conversations`)).status === 401)

  const zzj = api((await login('zzj')).cookie)
  const designer = api((await login('designer')).cookie)
  ok('设计师没有数据分析助手权限', (await designer('/api/ai/agent/conversations')).status === 403)
  ok('优化师没有创作助手权限', (await zzj('/api/recreate/assistant/skills')).status === 403)

  console.log('\n[数据分析助手]')
  const conv = await zzj('/api/ai/agent/conversations')
  ok('会话列表', conv.status === 200 && Array.isArray(conv.body.rows), conv.body)
  if (!SKIP_LLM) {
    const t0 = Date.now()
    const chat = await zzj('/api/ai/agent/chat', { method: 'POST', json: { message: '昨天消耗前 5 的短剧，带 ROI', clientRequestId: crypto.randomUUID() } })
    const frames = sseFrames(chat.text)
    const types = new Set(frames.map((f: any) => f.type))
    console.log(`    用时 ${((Date.now() - t0) / 1000).toFixed(1)}s，事件：${[...types].join(', ')}`)
    ok('对话返回 meta 与 done', types.has('meta') && types.has('done'), frames.filter((f: any) => f.type === 'error'))
    ok('调用了取数工具', types.has('step'))
    const card = frames.find((f: any) => f.type === 'dataCard')?.dataCard
    ok('下发数据卡片', !!card)
    const answer = frames.filter((f: any) => f.type === 'token').map((f: any) => f.content).join('')
    console.log(`    回答前 120 字：${answer.slice(0, 120).replace(/\n/g, ' ')}`)
    if (card) {
      const pv = await zzj('/api/ai/preview/data', { method: 'POST', json: { previewToken: card.previewToken } })
      ok('预览完整数据', pv.status === 200 && pv.body.rows.length > 0, pv.body)
      const csv = await zzj('/api/ai/preview/export/sync', { method: 'POST', json: { previewToken: card.previewToken } })
      ok('导出 CSV', csv.status === 200 && csv.text.includes(','))
      const other = api((await login('cpy')).cookie)
      ok('他人不能使用预览令牌', (await other('/api/ai/preview/data', { method: 'POST', json: { previewToken: card.previewToken } })).status === 403)
    }
    const done = frames.find((f: any) => f.type === 'done')
    if (done?.messageId) {
      ok('反馈', (await zzj('/api/ai/agent/feedback', { method: 'POST', json: { messageId: done.messageId, helpful: 1 } })).status === 200)
      ok('历史消息', (await zzj(`/api/ai/agent/conversation/${done.conversationId}`)).body.messages?.length >= 2)
    }
  }

  console.log('\n[二创工作台]')
  const projects = await designer('/api/recreate/projects')
  ok('项目列表', projects.status === 200 && projects.body.length >= 2, projects.body)
  const project = projects.body.find((p: any) => p.name.startsWith('替身新娘'))
  const others = await api((await login('designer2')).cookie)('/api/recreate/projects')
  const foreignId = others.body[0]?.id
  // 同设计组成员可以只读查看；改画布、助手仍然只认创建人；其他组 404
  const peer = await designer(`/api/recreate/projects/${foreignId}`)
  ok('同组同事的项目可只读查看', peer.status === 200 && peer.body.isOwner === false && peer.body.editable === false && peer.body.canvas?.production, peer.body)
  ok('自己的项目 editable=true', (await designer(`/api/recreate/projects/${project.id}`)).body.editable === true)
  ok('不能改同事的画布', (await designer(`/api/recreate/projects/${foreignId}/canvas/ops`, { method: 'POST', json: { op: { type: 'copy.create', content: 'x' } } })).status === 403)
  ok('不能修改同事的项目信息', (await designer(`/api/recreate/projects/${foreignId}/info`, { method: 'PUT', json: { name: '改名' } })).status === 404)
  ok('不能删除同事的项目', (await designer(`/api/recreate/projects/${foreignId}`, { method: 'DELETE' })).status === 404)
  ok('其他组不能访问', (await zzj(`/api/recreate/projects/${foreignId}`)).status === 404)
  ok('其他组不能补拉画布变更', (await zzj(`/api/recreate/projects/${foreignId}/changes?after=0`)).status === 404)

  // 任务列表（分页 + 筛选）
  const page1 = await designer('/api/recreate/projects/page?pageNum=1&pageSize=1')
  ok('任务列表分页', page1.status === 200 && page1.body.rows.length === 1 && page1.body.total >= 3, page1.body)
  const row0 = page1.body.rows[0]
  ok('任务列表行字段', ['projectId', 'projectName', 'shortPlayCode', 'coverUrl', 'pointsConsumed', 'createByName', 'isOwner', 'isCopy', 'contentUpdateTime'].every(k => k in row0), row0)
  const byName = await designer(`/api/recreate/projects/page?projectName=${encodeURIComponent(others.body[0].name)}`)
  ok('按项目名称筛选且含同组同事的项目', byName.body.rows.some((r: any) => r.projectId === foreignId && r.isOwner === false), byName.body)
  const me = (await designer('/api/auth/me')).body
  const mine = await designer(`/api/recreate/projects/page?designerIds=${me.id}`)
  ok('按设计师筛选只剩本人', mine.body.rows.length >= 1 && mine.body.rows.every((r: any) => r.isOwner), mine.body.rows?.map((r: any) => r.createByName))
  const byId = await designer(`/api/recreate/projects/page?projectId=${project.id}&startDate=2000-01-01&endDate=2099-12-31`)
  ok('按项目 ID 和日期范围筛选', byId.body.total === 1 && byId.body.rows[0].projectId === project.id, byId.body)
  ok('日期范围之外没有结果', (await designer(`/api/recreate/projects/page?startDate=2000-01-01&endDate=2000-01-02`)).body.total === 0)
  ok('其他组看不到该组的项目', (await zzj('/api/recreate/projects/page?pageSize=100')).body.rows.every((r: any) => r.projectId !== foreignId))
  ok('参数校验：日期格式', (await designer('/api/recreate/projects/page?startDate=2020/01/01')).status === 400)
  const designers = await designer('/api/recreate/designers')
  ok('设计师筛选项第一个是本人', designers.status === 200 && designers.body[0]?.isMe === true && designers.body.length >= 2, designers.body)

  // 复制与删除
  const copied = await designer(`/api/recreate/projects/${foreignId}/copy`, { method: 'POST' })
  ok('复制同事的项目，新项目归本人', copied.status === 200 && copied.body.id !== foreignId, copied.body)
  const copyRow = (await designer(`/api/recreate/projects/page?projectId=${copied.body.id}`)).body.rows[0]
  ok('复制出来的项目带「复制」标记和来源', copyRow?.isCopy === true && copyRow.sourceProjectId === foreignId && copyRow.isOwner === true && !!copyRow.sourceDesignerName, copyRow)
  const copyDetail = await designer(`/api/recreate/projects/${copied.body.id}`)
  const srcProd = peer.body.canvas.production
  ok('复制的画布内容一致（文案、素材组数量）', copyDetail.body.canvas.production.copies.length === srcProd.copies.length && copyDetail.body.canvas.production.unboundMaterials.length === srcProd.unboundMaterials.length, copyDetail.body.canvas.production)
  ok('同事不能删除别人复制走的项目', (await api((await login('designer2')).cookie)(`/api/recreate/projects/${copied.body.id}`, { method: 'DELETE' })).status === 404)
  ok('创建人删除自己的项目', (await designer(`/api/recreate/projects/${copied.body.id}`, { method: 'DELETE' })).status === 200)
  ok('删除后列表和详情都没有它', (await designer(`/api/recreate/projects/page?projectId=${copied.body.id}`)).body.total === 0 && (await designer(`/api/recreate/projects/${copied.body.id}`)).status === 404)
  ok('删除后不能再生成', (await designer('/api/recreate/generate/tasks', { method: 'POST', json: { projectId: copied.body.id, kind: 'image', model: 'mock-image-v1', prompt: 'x', count: 1, materialNodeId: 'mat_seed1' } })).status === 404)

  // 新建：名称可不填；改关联剧目
  const auto = await designer('/api/recreate/projects', { method: 'POST', json: {} })
  ok('新建项目名称可不填，自动命名', auto.status === 200 && typeof auto.body.name === 'string' && auto.body.name.length > 0, auto.body)
  const dramaCode = (await designer('/api/recreate/dramas')).body[0].code
  ok('修改项目信息（名称 + 关联剧目）', (await designer(`/api/recreate/projects/${auto.body.id}/info`, { method: 'PUT', json: { name: '冒烟改名', dramaCode } })).status === 200 && (await designer(`/api/recreate/projects/${auto.body.id}`)).body.drama?.code === dramaCode)
  ok('解除关联剧目', (await designer(`/api/recreate/projects/${auto.body.id}/info`, { method: 'PUT', json: { dramaCode: null } })).status === 200 && (await designer(`/api/recreate/projects/${auto.body.id}`)).body.drama === null)
  ok('关联不存在的剧目被拒绝', (await designer(`/api/recreate/projects/${auto.body.id}/info`, { method: 'PUT', json: { dramaCode: 'NOPE' } })).status === 400)
  await designer(`/api/recreate/projects/${auto.body.id}`, { method: 'DELETE' })

  const created = await designer(`/api/recreate/projects/${project.id}/canvas/ops`, { method: 'POST', json: { op: { type: 'copy.create', content: '冒烟测试文案', purpose: '测试' } } })
  ok('画布操作：新建文案', created.status === 200 && created.body.nodeIds.length === 1, created.body)
  ok('画布操作：参数校验', (await designer(`/api/recreate/projects/${project.id}/canvas/ops`, { method: 'POST', json: { op: { type: 'copy.update', nodeId: 'x', content: 'a'.repeat(600) } } })).status === 400)
  await designer(`/api/recreate/projects/${project.id}/canvas/ops`, { method: 'POST', json: { op: { type: 'node.delete', nodeIds: created.body.nodeIds } } })

  const before = (await designer('/api/recreate/points')).body.points
  const gen = await designer('/api/recreate/generate/tasks', { method: 'POST', json: { projectId: project.id, kind: 'image', model: 'mock-image-v1', prompt: '冒烟测试：婚礼现场', count: 1, materialNodeId: 'mat_seed1' } })
  ok('提交生成并冻结积分', gen.status === 200 && (await designer('/api/recreate/points')).body.points === before - 10, gen.body)
  const fail = await designer('/api/recreate/generate/tasks', { method: 'POST', json: { projectId: project.id, kind: 'image', model: 'mock-image-v1', prompt: '失败测试', count: 1, materialNodeId: 'mat_seed1' } })
  ok('提交会失败的生成', fail.status === 200)
  const poor = api((await login('designer2')).cookie)
  const poorProject = others.body[0]
  await poor(`/api/recreate/projects/${poorProject.id}/canvas/ops`, { method: 'POST', json: { op: { type: 'material.create', purpose: '测试' } } })
  console.log('    等待 mock 生成完成（约 10 秒）…')
  await new Promise(r => setTimeout(r, 10000))
  const task = await designer(`/api/recreate/generate/tasks/${gen.body.taskId}`)
  ok('生成完成', task.body.results?.[0]?.status === 'succeeded', task.body.results)
  const failedTask = await designer(`/api/recreate/generate/tasks/${fail.body.taskId}`)
  ok('模拟失败并退回积分', failedTask.body.results?.[0]?.status === 'failed' && (await designer('/api/recreate/points')).body.points === before - 10, failedTask.body.results)

  console.log('\n[创作助手]')
  const snap = await designer(`/api/recreate/assistant/threads/current?projectId=${project.id}`)
  ok('当前会话快照', snap.status === 200 && !!snap.body.thread?.threadId, snap.body)
  ok('不能在他人项目使用助手', (await designer(`/api/recreate/assistant/threads/current?projectId=${foreignId}`)).status === 403)
  ok('技能列表', (await designer('/api/recreate/assistant/skills')).body.skills?.length === 3)
  if (!SKIP_LLM && snap.body.thread) {
    const run = await designer(`/api/recreate/assistant/threads/${snap.body.thread.threadId}/runs`, { method: 'POST', json: { clientMessageId: crypto.randomUUID(), content: '读一下画布，告诉我现在有几个素材组', mentions: [] } })
    ok('创建运行', run.status === 200 && !!run.body.runId, run.body)
    const ev = await designer(`/api/recreate/assistant/runs/${run.body.runId}/events?after=0`)
    const events = sseFrames(ev.text) as any[]
    const types = new Set(events.map(e => e.type))
    console.log(`    事件：${[...types].join(', ')}`)
    ok('运行开始与结束', types.has('RUN_STARTED') && types.has('RUN_FINISHED'))
    ok('调用了读画布工具', events.some(e => e.type === 'TOOL_CALL_START' && e.toolCallName === 'get_canvas_overview'))
    const status = (await designer(`/api/recreate/assistant/runs/${run.body.runId}`)).body.status
    ok('运行状态为 completed', status === 'completed', status)
  }

  console.log(failed ? `\n失败 ${failed} 项` : '\n全部通过')
  process.exit(failed ? 1 : 0)
}

main().catch(e => { console.error(e); process.exit(1) })
