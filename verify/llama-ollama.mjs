/**
 * 用 node-llama-cpp 运行本地 GGUF 模型（Qwen3.5-9B），对外提供 Ollama 兼容接口（127.0.0.1:11434）：
 *   GET /api/tags、GET /api/version、POST /api/chat（NDJSON 流式 / 非流式，支持 tools 工具调用与 format=json）
 * 用途：本机下载不到 Ollama 安装包时的替代运行时。模型权重与 Ollama 用的是同一份 Qwen，应用代码不需要任何改动。
 * 启动：node llama-ollama.mjs [模型文件]，日志写入 llama-ollama.log
 */
import { createServer } from 'node:http'
import { appendFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { getLlama, LlamaChat } from 'node-llama-cpp'

const LOG = new URL('./llama-ollama.log', import.meta.url)
writeFileSync(LOG, '')
const log = s => appendFileSync(LOG, `[${new Date().toISOString().slice(11, 19)}] ${s}\n`)
const MODEL_FILE = process.argv[2] ?? fileURLToPath(new URL('../.runtime/gguf/Qwen3.5-9B-Q4_K_M.gguf', import.meta.url))
const MODEL_NAME = process.env.OLLAMA_MODEL || 'qwen3.5:9b'
const CONTEXT_SIZE = Number(process.env.LLAMA_CTX || 16384)
const SEQUENCES = Number(process.env.LLAMA_SEQUENCES || 2)

log(`加载模型 ${MODEL_FILE}`)
const llama = await getLlama()
log(`推理后端 gpu=${llama.gpu} 显存=${JSON.stringify(await llama.getVramState().catch(() => null))}`)
const model = await llama.loadModel({ modelPath: MODEL_FILE })
const context = await model.createContext({ contextSize: CONTEXT_SIZE, sequences: SEQUENCES })
log(`模型就绪：上下文 ${CONTEXT_SIZE}，并发 ${SEQUENCES}`)
{
  const probe = context.getSequence()
  const c = new LlamaChat({ contextSequence: probe })
  log(`对话模板：${c.chatWrapper?.wrapperName ?? c.chatWrapper?.constructor?.name}`)
  c.dispose({ disposeSequence: false })
  probe.dispose()
}

// ------------------------------------------------------------ 并发：每个请求占一个 context sequence
const free = []
const waiters = []
async function acquire() {
  if (context.sequencesLeft > 0) return context.getSequence()
  if (free.length) return free.pop()
  return new Promise(r => waiters.push(r))
}
function release(seq) {
  seq.clearHistory?.()
  const w = waiters.shift()
  if (w) w(seq)
  else free.push(seq)
}

// ------------------------------------------------------------ JSON Schema → node-llama-cpp 支持的子集
function toGbnf(schema) {
  if (!schema || typeof schema !== 'object') return { type: 'string' }
  if (schema.anyOf || schema.oneOf) {
    const opts = (schema.anyOf ?? schema.oneOf).map(toGbnf)
    return opts.length === 1 ? opts[0] : { oneOf: opts }
  }
  if (Array.isArray(schema.type)) return { oneOf: schema.type.map(t => toGbnf({ ...schema, type: t })) }
  const out = {}
  if (schema.description) out.description = String(schema.description).slice(0, 300)
  if (schema.enum) return { ...out, enum: schema.enum }
  if (schema.const !== undefined) return { ...out, const: schema.const }
  switch (schema.type) {
    case 'object': {
      // node-llama-cpp 的语法约束会把所有属性都当必填（required 不生效）。
      // 可选属性改为「原类型 或 null」，模型不需要时输出 null，返回前再去掉，避免被迫编造取值
      const required = new Set(schema.required ?? [])
      const props = {}
      for (const [k, v] of Object.entries(schema.properties ?? {})) {
        const sub = toGbnf(v)
        props[k] = required.has(k) ? sub : { oneOf: [sub, { type: 'null' }] }
      }
      return { ...out, type: 'object', properties: props }
    }
    case 'array': return { ...out, type: 'array', items: toGbnf(schema.items ?? {}), ...(schema.maxItems ? { maxItems: schema.maxItems } : {}) }
    case 'integer': return { ...out, type: 'integer' }
    case 'number': return { ...out, type: 'number' }
    case 'boolean': return { ...out, type: 'boolean' }
    case 'null': return { type: 'null' }
    default: {
      // 长度限制交给语法约束执行，模型即使陷入重复也会在上限处收尾，不会一直写到 maxTokens
      const len = {}
      if (Number.isInteger(schema.minLength)) len.minLength = schema.minLength
      if (Number.isInteger(schema.maxLength)) len.maxLength = schema.maxLength
      return { ...out, type: 'string', ...len }
    }
  }
}

/** 去掉值为 null 的键（对应上面可选属性的 null 取值），让应用侧的 zod 默认值生效 */
function stripNulls(v) {
  if (Array.isArray(v)) return v.map(stripNulls)
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([, x]) => x !== null).map(([k, x]) => [k, stripNulls(x)]))
  return v
}

// ------------------------------------------------------------ Ollama 消息 → node-llama-cpp 对话历史
function toHistory(messages) {
  const history = []
  let pendingModel = null
  for (const m of messages) {
    const text = typeof m.content === 'string' ? m.content : ''
    if (m.role === 'system') history.push({ type: 'system', text })
    else if (m.role === 'user') { pendingModel = null; history.push({ type: 'user', text }) }
    else if (m.role === 'assistant') {
      pendingModel = { type: 'model', response: [] }
      if (text) pendingModel.response.push(text)
      for (const c of m.tool_calls ?? []) pendingModel.response.push({ type: 'functionCall', name: c.function.name, params: c.function.arguments ?? {}, result: undefined })
      history.push(pendingModel)
    } else if (m.role === 'tool') {
      // 工具结果按顺序填回上一条 model 消息里尚未有结果的函数调用
      const call = pendingModel?.response.find(r => typeof r === 'object' && r.result === undefined)
      if (call) call.result = text
    }
  }
  // 没有收到结果的调用（不应发生）补空结果，保证模板合法
  for (const h of history) if (h.type === 'model') for (const r of h.response) if (typeof r === 'object' && r.result === undefined) r.result = ''
  if (history.at(-1)?.type !== 'model') history.push({ type: 'model', response: [] })
  return history
}

async function chat(body, onText) {
  const tools = body.tools ?? []
  const functions = tools.length
    ? Object.fromEntries(tools.map(t => [t.function.name, { description: t.function.description, params: toGbnf(t.function.parameters) }]))
    : undefined
  const opts = body.options ?? {}
  const seq = await acquire()
  const t0 = Date.now()
  try {
    const llamaChat = new LlamaChat({ contextSequence: seq })
    const history = toHistory(body.messages ?? [])
    let paramsTrace = ''
    const res = await llamaChat.generateResponse(history, {
      functions,
      onFunctionCallParamsChunk: c => { paramsTrace = (paramsTrace + (paramsTrace.endsWith(c.functionName + ':') ? '' : '') + c.paramsChunk).slice(-600); if (c.done) paramsTrace += ` [${c.functionName} done]` },
      temperature: opts.temperature ?? 0.2,
      // 与 Ollama 默认值一致（repeat_penalty 1.1、repeat_last_n 64）；不加会在长参数里陷入重复循环
      repeatPenalty: { penalty: opts.repeat_penalty ?? 1.1, lastTokens: opts.repeat_last_n ?? 64 },
      // 不开 DRY：实测它会惩罚工具参数里必须原样复制的日期和编码（2026-12-20 被写成 2026-12-00）。
      // 长文本循环改由字符串 maxLength 语法约束兜底，应用侧再去掉重复短语
      maxTokens: opts.num_predict > 0 ? opts.num_predict : 2048,
      budgets: { thoughtTokens: body.think ? 2048 : 0 },
      grammar: body.format === 'json' && !functions ? await llama.getGrammarFor('json') : undefined,
      onTextChunk: t => onText?.(t)
    })
    llamaChat.dispose({ disposeSequence: false })
    if (!res.functionCalls?.length && res.response.trim().length < 5) {
      log(`EMPTY 输出为空，函数参数片段尾部：${JSON.stringify(paramsTrace)}；最后一条消息：${JSON.stringify(body.messages?.at(-1)).slice(0, 300)}`)
      writeFileSync(new URL('./llama-last-empty.json', import.meta.url), JSON.stringify(body, null, 1))
    }
    const calls = (res.functionCalls ?? []).map(c => ({ function: { name: c.functionName, arguments: stripNulls(c.params ?? {}) } }))
    log(`chat tools=${tools.length} msgs=${body.messages?.length} → ${calls.length ? 'call ' + calls.map(c => `${c.function.name}(${JSON.stringify(c.function.arguments).slice(0, 300)})`).join(', ') : `text ${res.response.length} 字：${res.response.slice(0, 200).replace(/\n/g, ' ')}`} ${(Date.now() - t0) / 1000}s`)
    return { content: calls.length ? '' : res.response, toolCalls: calls, evalCount: res.lastEvaluation?.contextWindow?.length ?? 0 }
  } finally {
    release(seq)
  }
}

const handler = (req, res) => {
  let raw = ''
  req.on('data', c => { raw += c })
  req.on('end', async () => {
    if (req.url === '/api/tags') { res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify({ models: [{ name: MODEL_NAME, model: MODEL_NAME }] })) }
    if (req.url === '/api/version') return res.end(JSON.stringify({ version: 'node-llama-cpp' }))
    if (req.url !== '/api/chat') { res.statusCode = 404; return res.end('{}') }
    const body = JSON.parse(raw || '{}')
    const base = () => ({ model: body.model, created_at: new Date().toISOString() })
    const stream = body.stream !== false
    try {
      if (stream) {
        res.setHeader('Content-Type', 'application/x-ndjson')
        const out = await chat(body, t => res.write(JSON.stringify({ ...base(), message: { role: 'assistant', content: t }, done: false }) + '\n'))
        if (out.toolCalls.length) res.write(JSON.stringify({ ...base(), message: { role: 'assistant', content: '', tool_calls: out.toolCalls }, done: false }) + '\n')
        res.end(JSON.stringify({ ...base(), message: { role: 'assistant', content: '' }, done: true, done_reason: 'stop', eval_count: out.evalCount }) + '\n')
      } else {
        const out = await chat(body)
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify({ ...base(), message: { role: 'assistant', content: out.content, tool_calls: out.toolCalls.length ? out.toolCalls : undefined }, done: true, done_reason: 'stop' }))
      }
    } catch (e) {
      log(`ERROR ${e.stack ?? e.message}`)
      if (!res.headersSent) res.statusCode = 500
      res.end(JSON.stringify({ error: e.message }))
    }
  })
}

// 监听地址：默认只有本机 127.0.0.1。Docker（WSL2）里的容器要访问时，用 LLAMA_HOST 追加 WSL 虚拟网卡的地址，
// 例如 LLAMA_HOST=172.29.48.1。不要用 0.0.0.0：那样同一局域网里的其他机器也能直接调用你的 GPU。
const hosts = ['127.0.0.1', ...(process.env.LLAMA_HOST ?? '').split(',').map(s => s.trim()).filter(Boolean)]
const uniqueHosts = [...new Set(hosts)]
let settled = 0
const settle = () => { if (++settled === uniqueHosts.length) log('LLAMA_OLLAMA_READY :11434') }
for (const host of uniqueHosts) {
  const server = createServer(handler)
  // 追加的 WSL 地址监听失败（网卡还没起来等）不影响本机 127.0.0.1 的服务，只记日志
  server.on('error', e => { log(`ERROR 监听 ${host}:11434 失败：${e.message}`); settle() })
  server.listen(11434, host, () => { log(`监听 ${host}:11434`); settle() })
}
