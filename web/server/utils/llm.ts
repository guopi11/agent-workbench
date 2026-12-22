import { ChatOllama } from '@langchain/ollama'

/**
 * 本地大模型路由：替代原项目 ai-llm.usages（intent/analysis/agent 走 UURoute/边缘云网关）。
 * 所有用途都走本地 Ollama 的 Qwen；轻量用途可通过 OLLAMA_FAST_MODEL 配一个更小的模型。
 *
 * 用途与参数的取舍沿用原配置的结论：
 * - intent（路由、追问建议、标题）：分类任务，temperature=0，关闭思考，追求快
 * - agent（工具规划）/ analysis（收尾作答）：temperature 低（0.2），压住编造数字的倾向
 * - creative（创作助手）：temperature 0.7（Qwen 非思考模式的推荐值）。写文案、提示词需要多样性，
 *   实测 0.2 时模型会把同一条文案原样再写一遍
 */
export type LlmUsage = 'intent' | 'agent' | 'analysis' | 'creative'

const TEMPERATURE: Record<LlmUsage, number> = { intent: 0, agent: 0.2, analysis: 0.2, creative: 0.7 }

export function createChatModel(usage: LlmUsage, opts: { json?: boolean; maxTokens?: number } = {}) {
  const cfg = useRuntimeConfig()
  const model = usage === 'intent' && cfg.ollamaFastModel ? cfg.ollamaFastModel : cfg.ollamaModel
  return new ChatOllama({
    baseUrl: cfg.ollamaBaseUrl,
    model,
    temperature: TEMPERATURE[usage],
    numCtx: cfg.ollamaNumCtx,
    // Qwen 的思考模式：仅在 agent/analysis 用途且显式开启时启用
    think: usage !== 'intent' && cfg.ollamaThink,
    keepAlive: '30m',
    // 轻量用途（追问、摘要、标题）限制输出长度，防止小模型输出失控拖慢整轮
    numPredict: opts.maxTokens ?? (usage === 'intent' ? 400 : undefined),
    format: opts.json ? 'json' : undefined
  })
}

export function modelName(usage: LlmUsage = 'agent') {
  const cfg = useRuntimeConfig()
  return usage === 'intent' && cfg.ollamaFastModel ? cfg.ollamaFastModel : cfg.ollamaModel
}

/** 从模型输出里提取 JSON（容忍 ```json 包裹、前后多余文字） */
export function extractJson<T = unknown>(text: string): T | null {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/)
  const body = fenced?.[1] ?? text
  const start = body.search(/[[{]/)
  if (start < 0) return null
  const open = body[start]
  const close = open === '{' ? '}' : ']'
  const end = body.lastIndexOf(close)
  if (end <= start) return null
  try {
    return JSON.parse(body.slice(start, end + 1)) as T
  } catch {
    return null
  }
}

/** 去掉 Qwen 可能输出的 <think>…</think> 段 */
export function stripThink(text: string) {
  return text.replace(/<think>[\s\S]*?<\/think>/g, '').trim()
}
