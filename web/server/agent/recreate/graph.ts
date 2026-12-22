/**
 * 创作助手的 LangGraph 编排（替代外部 drama-agent 服务）。
 *
 *   START → agent ──有工具调用──→ tools ──→ agent …… ──无工具调用──→ END
 *
 * 人在回路（human-in-the-loop）：tools 节点发现本批工具里有 ask_user 或删除/断开类操作时，
 * 先 interrupt() 暂停整个运行（此时一个工具都还没执行），由前端展示问题卡/确认卡；
 * 用户提交后以 Command({ resume }) 恢复，tools 节点从头重跑，拿到用户决定后再逐个执行。
 * 状态由 PostgresSaver 按 thread_id（= 会话 ID）持久化，服务重启后仍可恢复。
 */
import { Annotation, END, interrupt, MessagesAnnotation, START, StateGraph } from '@langchain/langgraph'
import { PostgresSaver } from '@langchain/langgraph-checkpoint-postgres'
import { AIMessage, SystemMessage, ToolMessage, type BaseMessage } from '@langchain/core/messages'
import type { RunnableConfig } from '@langchain/core/runnables'
import type { StructuredToolInterface } from '@langchain/core/tools'
import pg from 'pg'
import { ASK_TOOL, CONFIRM_TOOLS, previewConfirm, recreateTools, RECREATE_TOOL_LABELS, type RecreateToolContext } from './tools'

export const MAX_AGENT_STEPS = 12
const CONTEXT_MESSAGES = 40
const TOOL_RESULT_MAX_CHARS = 5000
/**
 * 重复调用拦截：本次运行里与之前某次调用「工具名 + 参数」完全相同的写操作不再执行。
 * 本地小模型偶尔会无视错误、一字不差地重发同一个调用；拦到第 2 次就不再给工具，让模型直接总结。
 * 只读工具不拦（画布改动后重新读取是正常的）。
 */
const REPEAT_LIMIT = 2
const REPEATABLE_TOOLS = new Set(['get_canvas_overview', 'get_node_details', 'list_personal_assets', 'search_person_assets', 'list_models'])
const FINALIZE_HINT = '你刚才反复发出了参数完全相同的工具调用，系统已拦截。现在不要再调用任何工具，直接用一两句话告诉用户：已经完成了哪些操作、哪些没做成，需要的话请用户换个说法再试。'

/** 参数按键名排序后序列化，用来判断两次调用是否完全相同 */
function callSignature(name: string, args: unknown) {
  const sort = (v: unknown): unknown => Array.isArray(v) ? v.map(sort)
    : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k, sort((v as Record<string, unknown>)[k])])) : v
  return `${name}:${JSON.stringify(sort(args ?? {}))}`
}

/** 本次运行（最近一条用户消息之后）已经发出过的写操作调用签名，不含最后一条 AI 消息 */
function previousSignatures(messages: BaseMessage[]) {
  const sigs = new Set<string>()
  for (let i = messages.length - 2; i >= 0; i--) {
    const m = messages[i]!
    if (m.getType() === 'human') break
    if (m.getType() !== 'ai') continue
    for (const c of (m as AIMessage).tool_calls ?? []) if (!REPEATABLE_TOOLS.has(c.name)) sigs.add(callSignature(c.name, c.args))
  }
  return sigs
}

export interface RecreateRunContext extends RecreateToolContext {
  systemPrompt: string
}

/** interrupt 的载荷：一张卡片里的若干项 */
export interface InterruptPayload {
  kind: 'ask_user' | 'confirm'
  title: string
  items: Array<
    | { toolCallId: string; kind: 'question'; payload: { title?: string; questions: unknown[] } }
    | { toolCallId: string; kind: 'confirm'; payload: { toolName: string; arguments: Record<string, unknown>; preview: unknown } }
  >
}
/** 恢复时传入的用户决定 */
export type ResumeDecision =
  | { toolCallId: string; answers: Record<string, { values?: string[]; other?: string; text?: string }> }
  | { toolCallId: string; approved: boolean; note?: string }

const State = Annotation.Root({
  ...MessagesAnnotation.spec,
  steps: Annotation<number>({ reducer: (_a, b) => b, default: () => 0 }),
  /** 本次运行里被拦下的重复调用次数，达到 REPEAT_LIMIT 后强制收尾 */
  repeatHits: Annotation<number>({ reducer: (_a, b) => b, default: () => 0 })
})
type S = typeof State.State

const toolMap = new Map<string, StructuredToolInterface>(recreateTools.map(t => [t.name, t as unknown as StructuredToolInterface]))
const runCtx = (config?: RunnableConfig) => (config?.configurable as { recreate: RecreateRunContext }).recreate

/** 只带最近的消息进上下文；截断点不能落在工具结果上（否则工具结果找不到对应的调用） */
function trimContext(messages: BaseMessage[]) {
  if (messages.length <= CONTEXT_MESSAGES) return messages
  let start = messages.length - CONTEXT_MESSAGES
  while (start < messages.length && messages[start]!.getType() !== 'human') start++
  return messages.slice(start)
}

async function agentNode(state: S, config: RunnableConfig) {
  const ctx = runCtx(config)
  if (state.repeatHits >= REPEAT_LIMIT) {
    // 不绑定工具，模型只能输出文字，运行随之结束
    const res = (await createChatModel('creative').invoke([new SystemMessage(`${ctx.systemPrompt}\n\n# 现在\n${FINALIZE_HINT}`), ...trimContext(state.messages)], config)) as AIMessage
    return { messages: [new AIMessage({ content: res.content, id: res.id })], steps: state.steps + 1 }
  }
  const model = createChatModel('creative').bindTools(recreateTools)
  const res = (await model.invoke([new SystemMessage(ctx.systemPrompt), ...trimContext(state.messages)], config)) as AIMessage
  res.tool_calls?.forEach((c, i) => { if (!c.id) c.id = `call_${Date.now().toString(36)}_${i}` })
  return { messages: [res], steps: state.steps + 1 }
}

async function toolsNode(state: S, config: RunnableConfig) {
  const ctx = runCtx(config)
  const last = state.messages.at(-1) as AIMessage
  const calls = last.tool_calls ?? []

  // 1. 需要用户参与的调用：统一先暂停（恢复后 interrupt 直接返回用户决定）
  const gated = calls.filter(c => c.name === ASK_TOOL || CONFIRM_TOOLS.has(c.name))
  let decisions: ResumeDecision[] = []
  if (gated.length) {
    const items: InterruptPayload['items'] = []
    for (const c of gated) {
      if (c.name === ASK_TOOL) items.push({ toolCallId: c.id!, kind: 'question', payload: c.args as { title?: string; questions: unknown[] } })
      else items.push({ toolCallId: c.id!, kind: 'confirm', payload: { toolName: c.name, arguments: c.args, preview: await previewConfirm(ctx.projectId, ctx.user.id, c.name, c.args) } })
    }
    const hasQuestion = items.some(i => i.kind === 'question')
    const payload: InterruptPayload = {
      kind: hasQuestion ? 'ask_user' : 'confirm',
      title: hasQuestion ? ((gated.find(c => c.name === ASK_TOOL)?.args as { title?: string })?.title ?? '需要你补充一些信息') : '以下操作需要你确认',
      items
    }
    decisions = interrupt<InterruptPayload, ResumeDecision[]>(payload) ?? []
  }

  // 2. 逐个执行（画布操作有先后依赖，不并行）
  const out: BaseMessage[] = []
  const seen = previousSignatures(state.messages)
  let repeatHits = state.repeatHits
  for (const [i, call] of calls.entries()) {
    const id = call.id ?? `call_${i}`
    const label = RECREATE_TOOL_LABELS[call.name] ?? call.name
    const started = Date.now()
    await ctx.emit({ type: 'TOOL_CALL_START', toolCallId: id, toolCallName: call.name })
    await ctx.emit({ type: 'TOOL_CALL_ARGS', toolCallId: id, delta: JSON.stringify(call.args) })
    await ctx.emit({ type: 'TOOL_CALL_END', toolCallId: id })
    let content: string
    let status: 'completed' | 'failed' | 'rejected' = 'completed'
    let summary = label
    const decision = decisions.find(d => d.toolCallId === id)
    const gatedCall = call.name === ASK_TOOL || CONFIRM_TOOLS.has(call.name)
    const sig = callSignature(call.name, call.args)
    const repeated = !gatedCall && !REPEATABLE_TOOLS.has(call.name) && seen.has(sig)
    if (!gatedCall && !REPEATABLE_TOOLS.has(call.name)) seen.add(sig)
    if (repeated) {
      repeatHits++
      status = 'failed'
      content = JSON.stringify({ ok: false, skipped: true, error: '这个调用与本轮之前的一次完全相同（工具和参数一字不差），没有执行。不要重复调用；如果要的是新内容，请改写参数；如果任务已经完成，直接总结。' })
      summary = `${label}（重复调用，已跳过）`
    } else if (call.name === ASK_TOOL) {
      content = JSON.stringify({ answers: decision && 'answers' in decision ? decision.answers : {}, note: '这是用户的回答，请据此继续' })
      summary = '已收到你的回答'
    } else if (CONFIRM_TOOLS.has(call.name) && !(decision && 'approved' in decision && decision.approved)) {
      status = 'rejected'
      content = JSON.stringify({ ok: false, rejected: true, note: (decision && 'note' in decision && decision.note) || '用户拒绝了这个操作，不要再次尝试，询问用户想怎么调整' })
      summary = `${label}（已拒绝）`
    } else {
      const t = toolMap.get(call.name)
      try {
        if (!t) throw new Error(`没有名为 ${call.name} 的工具`)
        content = String(await t.invoke(call.args, config))
        const parsed = safeJson(content)
        if (parsed && parsed.ok === false) { status = 'failed'; summary = `${label}失败：${String(parsed.error ?? '')}` }
      } catch (e) {
        status = 'failed'
        const msg = (e as { statusMessage?: string; message?: string }).statusMessage ?? (e as Error).message
        content = JSON.stringify({ ok: false, error: msg })
        summary = `${label}失败：${msg}`
      }
    }
    await ctx.emit({ type: 'TOOL_CALL_RESULT', toolCallId: id, content: content.slice(0, 2000), status, summary, durationMs: Date.now() - started })
    ctx.addBlock({ type: 'tool', toolCallId: id, toolCallName: call.name, status, summary, durationMs: Date.now() - started })
    out.push(new ToolMessage({ tool_call_id: id, name: call.name, content: content.length > TOOL_RESULT_MAX_CHARS ? content.slice(0, TOOL_RESULT_MAX_CHARS) + '…' : content }))
  }
  return { messages: out, repeatHits }
}

function safeJson(s: string): Record<string, unknown> | null {
  try { return JSON.parse(s) } catch { return null }
}

function routeAfterAgent(s: S) {
  const last = s.messages.at(-1) as AIMessage | undefined
  if (!last?.tool_calls?.length) return END
  return 'tools'
}

const globalForGraph = globalThis as unknown as { __recreateGraph?: Promise<ReturnType<typeof build>> }

function build(checkpointer: PostgresSaver) {
  return new StateGraph(State)
    .addNode('agent', agentNode)
    .addNode('tools', toolsNode)
    .addEdge(START, 'agent')
    .addConditionalEdges('agent', routeAfterAgent, { tools: 'tools', [END]: END })
    // 步数用完就停在这里，交给 runner 收尾提示，避免本地模型陷入循环
    .addConditionalEdges('tools', (s: S) => (s.steps >= MAX_AGENT_STEPS ? END : 'agent'), { agent: 'agent', [END]: END })
    .compile({ checkpointer })
}

/** 懒加载：首次使用时建 langgraph schema 和检查点表（不放在 public，避免与 Prisma 迁移冲突） */
export function getRecreateGraph() {
  globalForGraph.__recreateGraph ??= (async () => {
    const url = useRuntimeConfig().databaseUrl
    const client = new pg.Client({ connectionString: url })
    await client.connect()
    await client.query('CREATE SCHEMA IF NOT EXISTS langgraph')
    await client.end()
    const checkpointer = PostgresSaver.fromConnString(url, { schema: 'langgraph' })
    await checkpointer.setup()
    return build(checkpointer)
  })().catch(e => {
    globalForGraph.__recreateGraph = undefined
    throw e
  })
  return globalForGraph.__recreateGraph
}
