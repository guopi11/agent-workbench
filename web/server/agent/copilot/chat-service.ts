/**
 * 一次对话运行的全流程（原 AiAgentController#chat + AiAgentOrchestrator 的外围）：
 * 会话与互斥 → 取上下文 → LangGraph 流式执行 → 事件转 SSE → 落库 → 追问建议 → 审计。
 */
import { randomUUID } from 'node:crypto'
import { AIMessage, HumanMessage, SystemMessage, type BaseMessage } from '@langchain/core/messages'
import type { SessionUser } from '../../utils/auth'
import type { SseWriter } from '../../utils/sse'
import { copilotGraph, RUN_TIME_BUDGET_MS, type CopilotRunContext } from './graph'
import { buildSystemPrompt, FOLLOWUP_PROMPT, MEMORY_PROMPT, TITLE_MAX } from './prompts'
import { loadUserProfile } from './profile'

const HISTORY_MESSAGES = 12
const RUN_GUARD_SECONDS = 600

/** 本进程内运行中的任务，用于取消；多实例部署时还会轮询 Redis 取消标记 */
const activeRuns = new Map<string, { controller: AbortController; userId: number }>()

export interface FollowUpSuggestion {
  category: 'deep_dive' | 'action' | 'pivot'
  text: string
  prompt: string
  reuseContext: boolean
}

export async function requestCancel(runId: string, userId: number) {
  const local = activeRuns.get(runId)
  if (local && local.userId !== userId) throw createError({ statusCode: 403, statusMessage: '只能停止自己的运行' })
  await useRedis().set(rk.copilotRunCancel(runId), String(userId), 'EX', 600)
  local?.controller.abort(new Error('cancelled'))
  return { cancelled: true }
}

export async function runCopilotChat(opts: {
  user: SessionUser
  sse: SseWriter
  conversationId?: number | null
  message: string
  imageUrls?: string[]
  clientRequestId?: string
}) {
  const { user, sse } = opts
  const redis = useRedis()
  const emit = (chunk: Record<string, unknown>) => sse.send(chunk)

  // 1. 幂等：同一 clientRequestId 只处理一次（前端重试、网关重放）
  if (opts.clientRequestId) {
    const ok = await redis.set(rk.clientRequest(user.id, opts.clientRequestId), '1', 'EX', 600, 'NX')
    if (!ok) {
      emit({ type: 'error', code: 'duplicate', message: '该消息已提交，请勿重复发送' })
      return
    }
  }

  // 2. 会话：没有就新建，首条消息前 30 字作标题
  let conversation = opts.conversationId
    ? await prisma.aiConversation.findFirst({ where: { id: opts.conversationId, userId: user.id, deletedAt: null } })
    : null
  if (opts.conversationId && !conversation) {
    emit({ type: 'error', message: '会话不存在或无权访问' })
    return
  }
  conversation ??= await prisma.aiConversation.create({ data: { userId: user.id, title: opts.message.slice(0, TITLE_MAX) } })

  // 3. 同一会话同时只允许一个运行
  const runId = randomUUID()
  const guardKey = rk.copilotRunGuard(conversation.id)
  const locked = await redis.set(guardKey, runId, 'EX', RUN_GUARD_SECONDS, 'NX')
  if (!locked) {
    emit({ type: 'error', code: 'busy', conversationId: conversation.id, message: '上一个问题还在回答中，请等待或先停止' })
    return
  }

  const controller = new AbortController()
  activeRuns.set(runId, { controller, userId: user.id })
  const cancelPoll = setInterval(async () => {
    if (await redis.exists(rk.copilotRunCancel(runId))) controller.abort(new Error('cancelled'))
  }, 1000)
  // 浏览器断开不取消运行：结果照常落库，用户刷新后能在历史里看到（与原实现一致）
  const budget = AbortSignal.timeout(RUN_TIME_BUDGET_MS)
  const signal = AbortSignal.any([controller.signal, budget])

  const started = Date.now()
  let status: 'success' | 'cancelled' | 'error' | 'timeout' = 'success'
  let errorText: string | null = null
  let answer = ''
  let reasoning = ''
  const ctx: CopilotRunContext = {
    user,
    emit,
    nextStep: (() => { let n = 0; return () => ++n })(),
    cards: [],
    querySpecs: [],
    trace: [],
    toolOutputs: [],
    systemPrompt: ''
  }

  try {
    emit({ type: 'meta', conversationId: conversation.id, runId, model: modelName('agent') })
    await prisma.aiMessage.create({ data: { conversationId: conversation.id, role: 'user', content: opts.message, imageUrls: opts.imageUrls ?? [] } })

    const profile = await loadUserProfile(user)
    ctx.systemPrompt = buildSystemPrompt(profile)
    const history = await loadHistory(conversation.id)

    emit({ type: 'progressPlan', answerMode: 'auto', steps: ['理解问题', '查询数据', '分析并作答'] })

    // 4. 流式执行：只把 agent/finalize 节点的模型输出转成 token；
    //    一轮输出最终带了工具调用时，先前流出的文字其实是「规划说明」，发 retract 让前端挪进思考过程
    const turnText = new Map<string, string>()
    const thinkState = new Map<string, boolean>()
    const stream = copilotGraph.streamEvents(
      { messages: [...history, new HumanMessage(opts.message)] },
      { version: 'v2', signal, recursionLimit: 30, configurable: { copilot: ctx } }
    )
    for await (const ev of stream) {
      const node = (ev.metadata as Record<string, unknown> | undefined)?.langgraph_node
      if (node !== 'agent' && node !== 'finalize') continue
      if (ev.event === 'on_chat_model_stream') {
        const chunk = ev.data?.chunk as { content?: unknown; additional_kwargs?: Record<string, unknown> } | undefined
        const r = chunk?.additional_kwargs?.reasoning_content
        if (typeof r === 'string' && r) { reasoning += r; emit({ type: 'reasoning', content: r }) }
        const text = contentText(chunk?.content)
        if (!text) continue
        // 兼容模型把思考写进 <think>…</think>
        for (const part of splitThink(text, ev.run_id, thinkState)) {
          if (part.think) { reasoning += part.text; emit({ type: 'reasoning', content: part.text }) }
          else if (part.text) {
            turnText.set(ev.run_id, (turnText.get(ev.run_id) ?? '') + part.text)
            emit({ type: 'token', content: part.text })
          }
        }
      } else if (ev.event === 'on_chat_model_end') {
        const out = ev.data?.output as AIMessage | undefined
        const text = turnText.get(ev.run_id) ?? ''
        if (out?.tool_calls?.length) {
          if (text) { emit({ type: 'retract', content: text }); reasoning += text + '\n' }
        } else if (text) {
          answer = text
        }
      }
    }
    answer = stripThink(answer)
    if (!answer) {
      answer = ctx.cards.length ? '数据已整理在下方卡片中。模型没有生成文字结论，建议把问题拆细后重问。' : '抱歉，这次没有得到有效回答，请换个问法再试。'
      emit({ type: 'token', content: answer })
    }
  } catch (e) {
    if (controller.signal.aborted) { status = 'cancelled'; errorText = '用户停止' }
    else if (budget.aborted) { status = 'timeout'; errorText = '超过 5 分钟运行预算' }
    else { status = 'error'; errorText = e instanceof Error ? e.message : String(e) }
    const message = status === 'cancelled' ? '已停止生成' : status === 'timeout' ? '本轮分析超时，已停止。请缩小时间范围或拆分问题后重试' : `AI 服务暂时不可用：${friendlyError(errorText)}`
    if (status !== 'cancelled') emit({ type: 'error', message })
  } finally {
    clearInterval(cancelPoll)
    activeRuns.delete(runId)
    await redis.del(guardKey)
  }

  // 5. 落库（停止和失败也保存已生成的部分，便于回看）
  const followUps = status === 'success' ? await generateFollowUps(opts.message, answer) : []
  const saved = await prisma.aiMessage.create({
    data: {
      conversationId: conversation.id,
      role: 'assistant',
      content: answer,
      reasoning: reasoning || null,
      toolTrace: ctx.trace as never,
      dataCards: ctx.cards.map(c => ({ ...c, previewToken: undefined })) as never,
      querySpecs: ctx.querySpecs as never,
      followUps: followUps as never,
      status
    }
  })
  await prisma.aiConversation.update({ where: { id: conversation.id }, data: { updatedAt: new Date() } })
  if (followUps.length) emit({ type: 'followUp', followUps })
  emit({ type: 'done', messageId: saved.id, conversationId: conversation.id, status })

  // 6. 审计 + 事实校验（audit 模式：只记录，不改写回答）
  // 系统提示词里的数字（日期、用户画像）也是有据可查的证据
  const groundingIssues = status === 'success' ? checkGrounding(answer, [...ctx.toolOutputs, ctx.systemPrompt]) : []
  await prisma.aiRunAudit.create({
    data: {
      runId,
      conversationId: conversation.id,
      userId: user.id,
      clientRequestId: opts.clientRequestId ?? null,
      model: modelName('agent'),
      status,
      steps: ctx.trace.length,
      toolCalls: ctx.trace.length,
      durationMs: Date.now() - started,
      groundingIssues: groundingIssues.length ? (groundingIssues as never) : undefined,
      error: errorText
    }
  }).catch(e => console.error('[copilot] audit failed', e))
  void compressMemoryIfNeeded(conversation.id)
}

// ------------------------------------------------------------------ 上下文与记忆

async function loadHistory(conversationId: number): Promise<BaseMessage[]> {
  const rows = await prisma.aiMessage.findMany({
    where: { conversationId, status: 'success' },
    orderBy: { id: 'desc' },
    take: HISTORY_MESSAGES,
    select: { role: true, content: true }
  })
  const summary = await useRedis().get(rk.copilotContext(conversationId))
  const msgs: BaseMessage[] = rows.reverse().map(r => (r.role === 'user' ? new HumanMessage(r.content) : new AIMessage(r.content.slice(0, 2000))))
  return summary ? [new SystemMessage(`更早的对话要点：${summary}`), ...msgs] : msgs
}

/** 会话超过 12 条后异步压缩更早的消息（原 MemoryCompressor），失败不影响主流程 */
async function compressMemoryIfNeeded(conversationId: number) {
  try {
    const count = await prisma.aiMessage.count({ where: { conversationId } })
    if (count <= HISTORY_MESSAGES) return
    const older = await prisma.aiMessage.findMany({
      where: { conversationId },
      orderBy: { id: 'desc' },
      skip: HISTORY_MESSAGES,
      take: 30,
      select: { role: true, content: true }
    })
    const text = older.reverse().map(m => `${m.role === 'user' ? '用户' : '助手'}：${m.content.slice(0, 400)}`).join('\n')
    const res = await createChatModel('intent').invoke([new SystemMessage(MEMORY_PROMPT), new HumanMessage(text)])
    const summary = stripThink(contentText(res.content)).slice(0, 600)
    if (summary) await useRedis().set(rk.copilotContext(conversationId), summary, 'EX', 7 * 24 * 3600)
  } catch (e) {
    console.warn('[copilot] memory compress failed', e)
  }
}

// ------------------------------------------------------------------ 追问建议

const STATIC_FOLLOWUPS: FollowUpSuggestion[] = [
  { category: 'deep_dive', text: '按国家拆开看看', prompt: '把刚才的结果按国家拆开，看看消耗和 ROI', reuseContext: true },
  { category: 'action', text: '哪些该关停或加量', prompt: '基于刚才的数据，用规则诊断哪些该关停、哪些该加量', reuseContext: true },
  { category: 'pivot', text: '和上周同期对比', prompt: '和上周同期对比，变化主要来自哪里', reuseContext: true }
]

export async function generateFollowUps(question: string, answer: string): Promise<FollowUpSuggestion[]> {
  try {
    const res = await createChatModel('intent', { json: true }).invoke([
      new SystemMessage(FOLLOWUP_PROMPT),
      new HumanMessage(`用户问题：${question}\n\n助手回答：${answer.slice(0, 1500)}`)
    ])
    let parsed = extractJson<unknown>(stripThink(contentText(res.content)))
    // 本地模型有时把 JSON 包成字符串再输出一遍
    if (typeof parsed === 'string') parsed = extractJson<unknown>(parsed)
    const p = parsed as { items?: unknown; followUps?: unknown; text?: unknown } | null
    const list = Array.isArray(parsed) ? parsed
      : Array.isArray(p?.items) ? (p!.items as unknown[])
      : Array.isArray(p?.followUps) ? (p!.followUps as unknown[])
      : p?.text ? [p] : []
    const valid = list
      .filter((x): x is FollowUpSuggestion => !!x && typeof (x as FollowUpSuggestion).text === 'string' && typeof (x as FollowUpSuggestion).prompt === 'string')
      .slice(0, 4)
      .map(x => ({ category: (['deep_dive', 'action', 'pivot'].includes(x.category) ? x.category : 'deep_dive') as FollowUpSuggestion['category'], text: x.text.slice(0, 24), prompt: x.prompt.slice(0, 200), reuseContext: true }))
    return valid.length >= 2 ? valid : STATIC_FOLLOWUPS
  } catch {
    return STATIC_FOLLOWUPS
  }
}

// ------------------------------------------------------------------ 事实校验（grounding audit）

/**
 * 抽取回答中的数字（≥3 位有效数字的金额/比例），在工具结果里找不到相近值的记为疑似编造。
 * 只做审计记录，供监控发现问题，不拦截回答（对应原 grounding-mode=audit）。
 */
function checkGrounding(answer: string, toolOutputs: string[]) {
  if (!toolOutputs.length) return []
  // 一律按绝对值比较：回答里列表符号「- 1.46」的「-」不是负号；增减用文字表达时证据里可能是负数
  const evidence: number[] = []
  for (const out of toolOutputs) for (const m of out.matchAll(/\d+(?:\.\d+)?/g)) evidence.push(Number(m[0]))
  const issues: Array<{ value: number; text: string }> = []
  const text = answer.replace(/\d{4}-\d{2}-\d{2}/g, ' ')
  for (const m of text.matchAll(/\$?(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)(%?)/g)) {
    const raw = m[1]!.replace(/,/g, '')
    const v = Number(raw)
    if (!Number.isFinite(v) || v < 100 && !m[2] && !raw.includes('.')) continue
    // 百分比：证据里可能是 33.3 也可能是 0.333；比例类小数允许四舍五入到两位
    const candidates = m[2] ? [v, v / 100] : [v]
    const found = candidates.some(c => evidence.some(e => Math.abs(e - c) <= Math.max(0.011, c * 0.005)))
    if (!found) issues.push({ value: v, text: m[0] })
  }
  return issues.slice(0, 20)
}

// ------------------------------------------------------------------ 工具函数

export function contentText(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) return content.map(p => (typeof p === 'string' ? p : (p as { text?: string })?.text ?? '')).join('')
  return ''
}

function splitThink(text: string, runId: string, state: Map<string, boolean>) {
  const parts: Array<{ think: boolean; text: string }> = []
  let rest = text
  let inThink = state.get(runId) ?? false
  while (rest) {
    const tag = inThink ? '</think>' : '<think>'
    const idx = rest.indexOf(tag)
    if (idx < 0) { parts.push({ think: inThink, text: rest }); break }
    if (idx > 0) parts.push({ think: inThink, text: rest.slice(0, idx) })
    inThink = !inThink
    rest = rest.slice(idx + tag.length)
  }
  state.set(runId, inThink)
  return parts
}

function friendlyError(msg: string | null) {
  if (!msg) return '未知错误'
  if (/ECONNREFUSED|fetch failed|connect/i.test(msg)) return '本地模型服务未启动（请检查 Ollama 容器）'
  if (/model .* not found|pull/i.test(msg)) return '模型尚未下载完成，请稍后重试'
  return msg.slice(0, 200)
}
