/**
 * 假 Ollama（127.0.0.1:11434）：实现 /api/chat（NDJSON 流式）与 /api/tags，按剧本返回工具调用和回答。
 * 用途：没有真实模型时，验证 LangGraph 编排、工具执行、SSE、interrupt/resume 整条链路。
 * 回答里的数字取自工具结果，所以 grounding 审计也能正常工作。
 */
import { createServer } from 'node:http'
import { appendFileSync } from 'node:fs'

const LOG = new URL('./fake-ollama.log', import.meta.url)
const log = s => appendFileSync(LOG, `[${new Date().toISOString().slice(11, 19)}] ${s}\n`)
const MODEL = 'qwen3.5:9b'

function sinceLastUser(messages) {
  let i = messages.length - 1
  while (i >= 0 && messages[i].role !== 'user') i--
  const user = messages[i]?.content ?? ''
  const after = messages.slice(i + 1)
  const calls = after.filter(m => m.role === 'assistant').flatMap(m => (m.tool_calls ?? []).map(c => c.function.name))
  const results = after.filter(m => m.role === 'tool').map(m => m.content)
  return { user, calls, results }
}
const parse = s => { try { return JSON.parse(s) } catch { return {} } }
const call = (name, args) => ({ tool_calls: [{ function: { name, arguments: args } }] })
const text = content => ({ content })

function copilot(system, messages) {
  const yesterday = system.match(/昨天：(\d{4}-\d{2}-\d{2})/)?.[1]
  const before = system.match(/前天：(\d{4}-\d{2}-\d{2})/)?.[1]
  const { user, calls, results } = sinceLastUser(messages)
  const last = parse(results.at(-1) ?? '{}')
  if (!calls.length) {
    if (/40002|报错|怎么办/.test(user)) return call('searchKnowledgeBase', { query: '素材上传 40002' })
    if (/为什么|下滑|原因/.test(user)) return call('compareByPeriod', { currentFrom: yesterday, currentTo: yesterday, previousFrom: before, previousTo: before, attributeBy: 'drama', title: '昨天 vs 前天 消耗变化归因' })
    if (/你好|谢谢/.test(user)) return text('你好！我可以帮你查投放数据、做归因和诊断。')
    return { content: '我先查一下昨天各短剧的数据。', ...call('queryReportData', { domain: 'ad', dimensions: ['drama'], metrics: ['spend', 'revenue', 'roi'], dateFrom: yesterday, dateTo: yesterday, topN: 5, title: '昨天消耗 Top5 短剧' }) }
  }
  if (last.error) return text(`查询失败：${last.error}`)
  if (last.rows && calls.at(-1) === 'searchKnowledgeBase') return text(`根据知识库「${last.rows[0].title}」：${last.rows[0].content.slice(0, 80)}`)
  if (last.topContributors) {
    const t = last.topContributors[0]
    return text(`**结论**：昨天消耗变化最大的是「${t.object}」，消耗从 $${t.previousSpend} 变为 $${t.currentSpend}，变化 $${t.spendDelta}。\n\n- 整体消耗变化 ${last.change.spendPct}%`)
  }
  if (last.rows?.length) {
    const r = last.rows[0]
    return text(`**结论**：昨天消耗最高的短剧是「${r.dramaName}」，消耗 $${r.spend}，ROI ${r.roi}。\n\n- 共 ${last.rowCount} 部短剧有消耗，合计 $${last.summary.spend}\n- 建议关注 ROI 低于 1 的剧`)
  }
  return text('没有查到数据。')
}

function recreate(messages) {
  const { user, calls, results } = sinceLastUser(messages)
  const last = parse(results.at(-1) ?? '{}')
  const ov = parse(results[calls.indexOf('get_canvas_overview')] ?? '{}')
  if (/文案/.test(user)) {
    if (!calls.length) return call('create_copy', { content: '她被所有人看不起，直到总裁当众单膝跪地。', purpose: '反转开场' })
    return text(`已新建前贴文案「${last.nodes?.[0]?.label ?? ''}」。`)
  }
  if (/问我|提问/.test(user)) {
    if (!calls.length) return call('ask_user', { title: '确认一下方向', questions: [{ id: 'mood', type: 'single', title: '想要什么情绪？', options: [{ value: 'tense', label: '紧张' }, { value: 'sweet', label: '甜蜜', recommended: true }] }] })
    return text(`好的，按「${parse(results.at(-1)).answers?.mood?.values?.[0] ?? '默认'}」方向来做。`)
  }
  if (/删/.test(user)) {
    if (!calls.length) return call('get_canvas_overview', {})
    if (!calls.includes('delete_nodes')) {
      const id = ov.unboundMaterials?.[0]?.nodeId
      return id ? call('delete_nodes', { nodeIds: [id] }) : text('画布上没有未连线的素材组。')
    }
    return text(last.rejected ? '好的，没有删除。' : '已删除该素材组。')
  }
  if (/生成/.test(user)) {
    if (!calls.length) return call('get_canvas_overview', {})
    if (!calls.includes('submit_generation')) {
      const m = ov.copies?.[0]?.materials?.[0]?.nodeId
      return call('submit_generation', { materialNodeId: m, kind: 'image', model: 'mock-image-v1', prompt: '婚礼现场，女主转身，电影感', ratio: '9:16', resolution: '1080p', count: 1, purpose: '冒烟测试' })
    }
    return text(last.ok ? `已提交生成，消耗 ${last.pointsCost} 积分。` : `提交失败：${last.error}`)
  }
  if (!calls.length) return call('get_canvas_overview', {})
  return text(`画布上现在有 ${ov.counts?.materials ?? 0} 个素材组、${ov.counts?.copies ?? 0} 条前贴文案。`)
}

function respond(body) {
  const messages = body.messages ?? []
  const system = messages.find(m => m.role === 'system')?.content ?? ''
  if (/给出 3 条/.test(system)) return text(JSON.stringify([{ category: 'deep_dive', text: '分国家看看', prompt: '昨天消耗前 5 的短剧分国家表现' }, { category: 'action', text: '诊断一下', prompt: '诊断昨天各短剧' }, { category: 'pivot', text: '和上周比', prompt: '和上周同期对比' }]))
  if (/压缩成/.test(system)) return text('用户关注昨天短剧消耗排行。')
  if (/创作助手/.test(system)) return recreate(messages)
  return copilot(system, messages)
}

createServer((req, res) => {
  let raw = ''
  req.on('data', c => { raw += c })
  req.on('end', () => {
    if (req.url === '/api/tags') { res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify({ models: [{ name: MODEL, model: MODEL }] })) }
    if (req.url === '/api/version') return res.end(JSON.stringify({ version: 'fake' }))
    if (req.url !== '/api/chat') { res.statusCode = 404; return res.end('{}') }
    const body = JSON.parse(raw || '{}')
    const out = respond(body)
    log(`chat tools=${body.tools?.length ?? 0} last=${body.messages?.at(-1)?.role} -> ${out.tool_calls ? 'call ' + out.tool_calls[0].function.name : 'text'}`)
    const base = { model: body.model, created_at: new Date().toISOString() }
    const lines = []
    // 文本分几段流出，模拟逐字输出
    const content = out.content ?? ''
    const parts = content ? content.match(/.{1,12}/gs) : []
    for (const p of parts) lines.push({ ...base, message: { role: 'assistant', content: p }, done: false })
    if (out.tool_calls) lines.push({ ...base, message: { role: 'assistant', content: '', tool_calls: out.tool_calls }, done: false })
    lines.push({ ...base, message: { role: 'assistant', content: '' }, done: true, done_reason: 'stop', total_duration: 1000000, prompt_eval_count: 100, eval_count: 20 })
    if (body.stream === false) {
      res.setHeader('Content-Type', 'application/json')
      return res.end(JSON.stringify({ ...base, message: { role: 'assistant', content, tool_calls: out.tool_calls }, done: true, done_reason: 'stop', prompt_eval_count: 100, eval_count: 20 }))
    }
    res.setHeader('Content-Type', 'application/x-ndjson')
    for (const l of lines) res.write(JSON.stringify(l) + '\n')
    res.end()
  })
}).listen(11434, '127.0.0.1', () => log('FAKE_OLLAMA_READY'))
