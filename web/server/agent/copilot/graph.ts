/**
 * 数据分析助手的 LangGraph 编排（原 AiAgentOrchestrator 的规划循环）。
 *
 *   START → agent ──有工具调用──→ tools ──未超预算──→ agent
 *             │                     └──超预算──→ finalize → END
 *             └──无工具调用（最终回答）──→ END
 *
 * 预算沿用原项目常量：最多 5 步规划（MAX_STEPS）、6 次工具调用（MAX_TOOL_CALLS），
 * 单个工具 60 秒超时（TOOL_AWAIT_TIMEOUT_MS），整轮 5 分钟（RUN_TIME_BUDGET_MS）。
 */
import { Annotation, END, MessagesAnnotation, START, StateGraph } from '@langchain/langgraph'
import { AIMessage, HumanMessage, SystemMessage, ToolMessage, type BaseMessage } from '@langchain/core/messages'
import type { RunnableConfig } from '@langchain/core/runnables'
import type { StructuredToolInterface } from '@langchain/core/tools'
import { copilotTools, TOOL_LABELS, type CopilotToolContext } from './tools'

export const MAX_STEPS = 5
export const MAX_TOOL_CALLS = 6
export const TOOL_TIMEOUT_MS = 60_000
export const RUN_TIME_BUDGET_MS = 5 * 60_000
/** 单条工具结果喂给模型的字符上限，防止撑爆本地模型上下文 */
const TOOL_RESULT_MAX_CHARS = 6000

export interface CopilotRunContext extends CopilotToolContext {
  systemPrompt: string
  trace: Array<{ step: number; tool: string; args: unknown; ok: boolean; summary: string; durationMs: number }>
  toolOutputs: string[]
}

const State = Annotation.Root({
  ...MessagesAnnotation.spec,
  steps: Annotation<number>({ reducer: (_a, b) => b, default: () => 0 }),
  toolCalls: Annotation<number>({ reducer: (_a, b) => b, default: () => 0 }),
  /** 是否已经因「未取数就给数据」纠正过一次 */
  nudged: Annotation<boolean>({ reducer: (_a, b) => b, default: () => false })
})
type S = typeof State.State

// 统一成接口类型，否则 12 个工具的联合类型无法按名字取出后直接调用
const toolMap = new Map<string, StructuredToolInterface>(copilotTools.map(t => [t.name, t as unknown as StructuredToolInterface]))

function runCtx(config?: RunnableConfig): CopilotRunContext {
  return (config?.configurable as { copilot: CopilotRunContext }).copilot
}

function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} 执行超过 ${ms / 1000} 秒，已放弃；请缩小时间范围或筛选条件后重试`)), ms)
    p.then(v => { clearTimeout(timer); resolve(v) }, e => { clearTimeout(timer); reject(e) })
  })
}

/** 返回业务数据的工具；解析名称、查知识库不算取数 */
const DATA_TOOLS = new Set(['queryReportData', 'getSummary', 'getTrend', 'compareByPeriod', 'compareByDimensions', 'diagnoseByRules', 'predictDramaPerformance', 'analyzeMaterialReference', 'referenceSameIpHighlights'])

/**
 * 还没取到任何业务数据时，回答里出现 2 个以上「数据样」的数字（金额、百分比、三位以上的数、两位小数）就视为在给数据。
 * 系统提示词里本来就有的数字（日期、用户画像）不算。
 */
function looksLikeData(text: string, evidence: string) {
  const known = new Set((evidence.match(/\d+(?:\.\d+)?/g) ?? []).map(n => Number(n).toFixed(2)))
  const nums = text.replace(/\d{4}-\d{2}-\d{2}/g, ' ').match(/\$\s?[\d,]+(?:\.\d+)?|\d[\d,]*(?:\.\d+)?\s?%|\d{3,}(?:,\d{3})*(?:\.\d+)?|\d+\.\d{2,}/g) ?? []
  const unknown = nums.filter(n => !known.has(Number(n.replace(/[$,%\s]/g, '')).toFixed(2)))
  return unknown.length >= 2
}

export const NUDGE_TEXT = '（系统提示）你刚才没有调用任何工具就给出了数据，这些数据不可信。请先调用合适的工具查询（名称先用 lookupDictionary 解析），再只根据工具结果回答；与数据无关的问题请直接说明。'

async function agentNode(state: S, config: RunnableConfig) {
  const ctx = runCtx(config)
  const model = createChatModel('agent').bindTools(copilotTools)
  const res = (await model.invoke([new SystemMessage(ctx.systemPrompt), ...state.messages], config)) as AIMessage
  // 本地模型的工具调用可能没有 id，补上，保证 ToolMessage 能对上
  res.tool_calls?.forEach((c, i) => { if (!c.id) c.id = `call_${state.steps}_${i}` })

  // 防编造：本地小模型有时不取数就直接写出数字（包括只解析了名称、还没查数据就作答）。
  // 撤回这段回答，提示它先取数，最多纠正一次。系统提示词里已给出的画像数字视为有据可查
  const text = typeof res.content === 'string' ? res.content : ''
  const toolMessages = state.messages.filter(m => m.getType() === 'tool') as ToolMessage[]
  const fetchedData = toolMessages.some(m => DATA_TOOLS.has(m.name ?? ''))
  // 证据 = 系统提示词 + 已有的全部工具结果（知识库、字典里的数字也算有据）
  const evidence = [ctx.systemPrompt, ...toolMessages.map(m => String(m.content))].join('\n')
  if (!res.tool_calls?.length && !fetchedData && !state.nudged && looksLikeData(stripThink(text), evidence)) {
    ctx.emit({ type: 'retract', content: text, reason: 'ungrounded' })
    ctx.emit({ type: 'step', tool: 'guard', message: '检测到未取数的回答，正在重新查询…' })
    ctx.emit({ type: 'toolResult', tool: 'guard', ok: true, message: '已撤回未经取数的回答，改为先查询数据' })
    return { messages: [new HumanMessage(NUDGE_TEXT)], steps: state.steps + 1, nudged: true }
  }
  return { messages: [res], steps: state.steps + 1 }
}

async function toolsNode(state: S, config: RunnableConfig) {
  const ctx = runCtx(config)
  const last = state.messages.at(-1) as AIMessage
  const calls = last.tool_calls ?? []
  const remaining = MAX_TOOL_CALLS - state.toolCalls
  const results = await Promise.all(
    calls.map(async (call, i): Promise<BaseMessage> => {
      const id = call.id ?? `call_${state.steps}_${i}`
      if (i >= remaining) {
        return new ToolMessage({ tool_call_id: id, name: call.name, content: '工具调用次数已达上限（这不代表数据不存在）。请基于已有结果回答，并告诉用户可以缩小问题范围后再问。' })
      }
      const t = toolMap.get(call.name)
      if (!t) return new ToolMessage({ tool_call_id: id, name: call.name, content: `没有名为 ${call.name} 的工具` })
      const label = TOOL_LABELS[call.name] ?? call.name
      const started = Date.now()
      ctx.emit({ type: 'step', tool: call.name, message: `正在${label}…`, args: call.args })
      try {
        const out = String(await withTimeout(t.invoke(call.args, config), TOOL_TIMEOUT_MS, label))
        const durationMs = Date.now() - started
        const summary = summarize(out)
        ctx.trace.push({ step: ctx.trace.length + 1, tool: call.name, args: call.args, ok: true, summary, durationMs })
        ctx.toolOutputs.push(out)
        ctx.emit({ type: 'toolResult', tool: call.name, ok: true, message: summary, durationMs })
        return new ToolMessage({ tool_call_id: id, name: call.name, content: out.length > TOOL_RESULT_MAX_CHARS ? out.slice(0, TOOL_RESULT_MAX_CHARS) + '…（已截断）' : out })
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e)
        const durationMs = Date.now() - started
        ctx.trace.push({ step: ctx.trace.length + 1, tool: call.name, args: call.args, ok: false, summary: msg, durationMs })
        ctx.emit({ type: 'toolResult', tool: call.name, ok: false, message: `${label}失败：${msg}`, durationMs })
        // 错误回给模型，让它修正参数重试或如实告知用户
        return new ToolMessage({ tool_call_id: id, name: call.name, content: JSON.stringify({ error: msg.slice(0, 800) }) })
      }
    })
  )
  return { messages: results, toolCalls: state.toolCalls + calls.length }
}

async function finalizeNode(state: S, config: RunnableConfig) {
  const ctx = runCtx(config)
  const model = createChatModel('analysis')
  const res = await model.invoke(
    [
      new SystemMessage(ctx.systemPrompt),
      ...state.messages,
      new SystemMessage('取数预算已用完，不要再调用工具。请只基于上面已有的工具结果直接给出结论；没有取到数据的部分如实说明。')
    ],
    config
  )
  return { messages: [res] }
}

function hasToolCalls(m: BaseMessage | undefined) {
  return !!(m && 'tool_calls' in m && (m as AIMessage).tool_calls?.length)
}

function summarize(out: string): string {
  try {
    const j = JSON.parse(out)
    if (j.error) return `失败：${j.error}`
    if (typeof j.rowCount === 'number') return `取到 ${j.rowCount} 行`
    if (j.candidates) return `找到 ${j.candidates.length} 个候选`
    if (j.summary) return '已取得汇总'
    if (j.counts) return `诊断完成：${Object.entries(j.counts).map(([k, v]) => `${k}${v}`).join('、')}`
    if (j.topContributors) return `找到 ${j.topContributors.length} 个主要变化来源`
    return '完成'
  } catch {
    return '完成'
  }
}

export const copilotGraph = new StateGraph(State)
  .addNode('agent', agentNode)
  .addNode('tools', toolsNode)
  .addNode('finalize', finalizeNode)
  .addEdge(START, 'agent')
  // 有工具调用就先执行完（保证每个 tool_call 都有对应结果），预算判断放在 tools 之后
  .addConditionalEdges('agent', (s: S) => {
    const last = s.messages.at(-1)
    if (hasToolCalls(last)) return 'tools'
    // 刚插入了防编造提示：回到 agent 重新规划
    if (last?.getType() === 'human' && last.content === NUDGE_TEXT) return 'agent'
    return END
  }, { tools: 'tools', agent: 'agent', [END]: END })
  .addConditionalEdges('tools', (s: S) => (s.toolCalls >= MAX_TOOL_CALLS || s.steps >= MAX_STEPS ? 'finalize' : 'agent'), { agent: 'agent', finalize: 'finalize' })
  .addEdge('finalize', END)
  .compile()
