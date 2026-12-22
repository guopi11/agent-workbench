/**
 * PRE_ROLL_TEXT 的本地 Qwen 实现（替代原 UURoute chat/completions + PreRollTextResponseParser）。
 *
 * 生成策略（docs/analysis/aivideo.md §8.5）：每个候选单独调用一次，带切入角度并要求避开已生成候选；
 * 输出 {"candidate":{...}}，按 §4.4 全部规则校验，另做两项自动修正（镜号重排、时长差 ≤ 镜头数时自动调整，均写 warning）；
 * 校验失败把错误与上次输出交回模型做修复重试，每个候选最多 2 次；仍失败则整个任务失败（全有或全无，与原版一致）。
 *
 * 结构化输出：@langchain/ollama 的 format 支持传 JSON Schema 对象，但本机模型服务（node-llama-cpp 的 Ollama 兼容实现，
 * verify/llama-ollama.mjs）只认 format: 'json'（对象会被忽略、没有语法约束），所以这里只用 json 模式 + 严格校验。
 */
import { AIMessage, HumanMessage, SystemMessage, type BaseMessage } from '@langchain/core/messages'
import { AI_VIDEO_MESSAGES, narrationWordRange, SHOT_LIMITS, targetShotCount, type Shot } from '#shared/aivideo'
import { countEnglishWords } from '../common'
import { ANGLE_POOL, buildPreRollTextUser, buildRepairUser, PRE_ROLL_TEXT_PROMPT_VERSION, PRE_ROLL_TEXT_SYSTEM } from '../prompts/pre-roll-text'
import type { CandidateStat, GeneratedCandidate } from '../types'

export const MAX_REPAIRS = 2
const CALL_TIMEOUT_MS = Number(process.env.AIVIDEO_LLM_TIMEOUT_MS || 300_000)
const MAX_TOKENS = 3000

// ------------------------------------------------------------------ 全局文本并发 1（进程内互斥）

let slotBusy = false
const waiters: Array<() => void> = []

export function textSlotBusy() { return slotBusy || waiters.length > 0 }

async function acquire(waitMs?: number): Promise<boolean> {
  if (!slotBusy) { slotBusy = true; return true }
  return new Promise(resolve => {
    let timer: ReturnType<typeof setTimeout> | null = null
    const w = () => { if (timer) clearTimeout(timer); resolve(true) }
    waiters.push(w)
    if (waitMs !== undefined) timer = setTimeout(() => { const i = waiters.indexOf(w); if (i >= 0) waiters.splice(i, 1); resolve(false) }, waitMs)
  })
}
function release() {
  const next = waiters.shift()
  if (next) next() // 直接把占用权交给下一个
  else slotBusy = false
}

/** 在文本槽里执行（排队等待） */
export async function withTextSlot<T>(fn: () => Promise<T>): Promise<T> {
  await acquire()
  try { return await fn() } finally { release() }
}

/** 最多等 waitMs 拿槽，拿不到返回 null（解说 mock 写解说词用：等不到就用模板） */
export async function tryTextSlot<T>(fn: () => Promise<T>, waitMs: number): Promise<T | null> {
  if (!(await acquire(waitMs))) return null
  try { return await fn() } finally { release() }
}

// ------------------------------------------------------------------ 模型调用

export class TextGenerationError extends Error {
  constructor(readonly code: 'LLM_RESPONSE_INVALID' | 'LLM_UNAVAILABLE' | 'TEXT_COMPLETE_FAILED' | 'CANCELED', message: string, readonly stats: CandidateStat[] = []) {
    super(message)
  }
}

export const isLlmUnavailable = (e: unknown) => /ECONNREFUSED|fetch failed|connect|ENOTFOUND|socket hang up/i.test((e as Error)?.message ?? '')

function contentText(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) return content.map(c => (typeof c === 'string' ? c : (c as { text?: string }).text ?? '')).join('')
  return ''
}

/**
 * 调一次本地模型，返回文本与实际模型名。
 *
 * 注意：不要开 Ollama 的 format=json。本机模型服务（verify/llama-ollama.mjs，node-llama-cpp）实现它的方式是 JSON 语法约束，
 * 对 Qwen3.5 不稳定：实测 3 次里 3 次输出不是合法 JSON（`{"` 后面接一长串空白 / 缺键名，或把 <think> 和空白循环混在一起），
 * 不加 format 则 3 次全是合法 JSON，而且更快（约 2.5 秒 vs 4 秒）。靠提示词要求 + 严格校验 + 修复重试 + extractBalancedJson 容错。
 */
export async function invokeJson(messages: BaseMessage[], maxTokens = MAX_TOKENS): Promise<{ text: string; model: string }> {
  const model = createChatModel('creative', { maxTokens })
  const res = await model.invoke(messages, { signal: AbortSignal.timeout(CALL_TIMEOUT_MS) })
  const meta = (res.response_metadata ?? {}) as { model?: string }
  return { text: stripThink(contentText(res.content)), model: meta.model || modelName('creative') }
}

/**
 * 从模型输出里取第一个完整的 JSON 对象：去掉 <think> 段与 ``` 围栏，按括号配对（跳过字符串内容里的括号与转义）截取，再 JSON.parse。
 * 比「第一个 { 到最后一个 }」稳：模型在 JSON 前后加解释、或后面又跟了一个对象时也能取对。取不到返回 null。
 */
export function extractBalancedJson(text: string): unknown | null {
  const s = stripThink(text).replace(/```(?:json)?/gi, '')
  for (let from = s.indexOf('{'); from >= 0; from = s.indexOf('{', from + 1)) {
    let depth = 0
    let inStr = false
    for (let i = from; i < s.length; i++) {
      const ch = s[i]!
      if (inStr) {
        if (ch === '\\') i++
        else if (ch === '"') inStr = false
        continue
      }
      if (ch === '"') inStr = true
      else if (ch === '{') depth++
      else if (ch === '}' && --depth === 0) {
        try { return JSON.parse(s.slice(from, i + 1)) } catch { break }
      }
    }
  }
  return null
}

// ------------------------------------------------------------------ 解析与校验（§4.4 + §8.5 两项自动修正）

/** 「JSON 外层结构不对」类错误（区别于镜头数、时长这类内容错误）：修复重试后还出现，就整体重来 */
const STRUCTURE_ERROR_RE = /^(输出必须是一个 JSON 对象|根对象只能包含|candidate 必须是对象|candidate 只能且必须包含)/
const CANDIDATE_KEYS = ['contentText', 'narrationText', 'shots']
const SHOT_REQUIRED = ['shotNo', 'shotSize', 'cameraMovement', 'durationSeconds', 'visualContent']
const SHOT_ALLOWED = [...SHOT_REQUIRED, 'dialogueNarration', 'soundBgm', 'notes']
const CJK_RE = /[\u3400-\u9fff\uf900-\ufaff]/

export type ParseResult =
  | { ok: true; candidate: GeneratedCandidate; renumbered: boolean; durationAdjusted: boolean; lenientJson: boolean; wordCount: number }
  | { ok: false; error: string }

const sameKeys = (o: Record<string, unknown>, keys: string[]) => {
  const k = Object.keys(o)
  return k.length === keys.length && keys.every(x => k.includes(x))
}

/** 校验一次模型输出（单候选契约），通过时返回规范化候选与自动修正记录 */
export function parseCandidateOutput(raw: string, durationSeconds: number, previous: string[] = []): ParseResult {
  const fail = (error: string): ParseResult => ({ ok: false, error })
  const text = raw.trim()
  let root: unknown
  let lenientJson = false
  try { root = JSON.parse(text) } catch {
    root = extractBalancedJson(text)
    lenientJson = root !== null
  }
  if (!root || typeof root !== 'object' || Array.isArray(root)) return fail('输出必须是一个 JSON 对象')
  const r = root as Record<string, unknown>
  if (!sameKeys(r, ['candidate'])) return fail(`根对象只能包含 candidate 一个键（实际：${Object.keys(r).join(', ') || '空'}）`)
  const c = r.candidate
  if (!c || typeof c !== 'object' || Array.isArray(c)) return fail('candidate 必须是对象')
  const co = c as Record<string, unknown>
  if (!sameKeys(co, CANDIDATE_KEYS)) return fail(`candidate 只能且必须包含 contentText、narrationText、shots 三个字段（实际：${Object.keys(co).join(', ')}）`)
  if (typeof co.contentText !== 'string' || !co.contentText.trim()) return fail('contentText 必须是非空字符串')
  if (typeof co.narrationText !== 'string' || !co.narrationText.trim()) return fail('narrationText 必须是非空字符串')
  const contentTextV = co.contentText.trim()
  const narrationText = co.narrationText.trim().replace(/\s+/g, ' ')
  if (CJK_RE.test(narrationText)) return fail('narrationText 必须只用英文，不能包含中文')
  if (!Array.isArray(co.shots)) return fail('shots 必须是数组')
  if (co.shots.length < SHOT_LIMITS.minShots || co.shots.length > SHOT_LIMITS.maxShots) return fail(AI_VIDEO_MESSAGES.shotCount)

  const warnings: string[] = []
  const shots: Shot[] = []
  for (const [i, s] of co.shots.entries()) {
    if (!s || typeof s !== 'object' || Array.isArray(s)) return fail(`shots[${i}] 必须是对象`)
    const so = s as Record<string, unknown>
    const missing = SHOT_REQUIRED.filter(k => !(k in so))
    if (missing.length) return fail(`shots[${i}] 缺少字段 ${missing.join('、')}`)
    const extra = Object.keys(so).filter(k => !SHOT_ALLOWED.includes(k))
    if (extra.length) return fail(`shots[${i}] 包含不允许的字段 ${extra.join('、')}`)
    if (typeof so.shotNo !== 'number' || !Number.isInteger(so.shotNo)) return fail(`shots[${i}].shotNo 必须是整数`)
    if (typeof so.durationSeconds !== 'number' || !Number.isInteger(so.durationSeconds)) return fail(`shots[${i}].durationSeconds 必须是整数`)
    if (so.durationSeconds < SHOT_LIMITS.minShotSeconds || so.durationSeconds > SHOT_LIMITS.maxShotSeconds) return fail(AI_VIDEO_MESSAGES.shotDuration)
    const req = (k: 'shotSize' | 'cameraMovement' | 'visualContent', max: number) => {
      const v = so[k]
      if (typeof v !== 'string' || !v.trim()) return `shots[${i}].${k} 必须是非空字符串`
      if (v.trim().length > max) return AI_VIDEO_MESSAGES.fieldLength(`shots[${i}].${k}`, max)
      return null
    }
    const e = req('shotSize', SHOT_LIMITS.shotSizeMax) ?? req('cameraMovement', SHOT_LIMITS.cameraMovementMax) ?? req('visualContent', SHOT_LIMITS.visualContentMax)
    if (e) return fail(e)
    const opt = (k: 'dialogueNarration' | 'soundBgm' | 'notes'): string | null | 'invalid' => {
      const v = so[k]
      if (v === undefined || v === null) return null
      if (typeof v !== 'string') return 'invalid'
      const t = v.trim()
      if (!t) return null
      if (t.length > SHOT_LIMITS.optionalFieldMax) {
        warnings.push(`shots[${i}].${k} 超过 ${SHOT_LIMITS.optionalFieldMax} 字，已截断`)
        return t.slice(0, SHOT_LIMITS.optionalFieldMax)
      }
      return t
    }
    const dn = opt('dialogueNarration'); const sb = opt('soundBgm'); const nt = opt('notes')
    if (dn === 'invalid' || sb === 'invalid' || nt === 'invalid') return fail(`shots[${i}] 的可选字段必须是字符串或 null`)
    shots.push({
      shotNo: so.shotNo, shotSize: (so.shotSize as string).trim(), cameraMovement: (so.cameraMovement as string).trim(), durationSeconds: so.durationSeconds,
      visualContent: (so.visualContent as string).trim(), dialogueNarration: dn, soundBgm: sb, notes: nt
    })
  }

  // 自动修正 1：镜号不连续 → 按数组顺序重排
  let renumbered = false
  if (shots.some((s, i) => s.shotNo !== i + 1)) {
    shots.forEach((s, i) => { s.shotNo = i + 1 })
    renumbered = true
    warnings.push('镜号已自动重排')
  }
  // 自动修正 2：总时长差值 ≤ 镜头数 → 从最长镜头开始逐秒增减（每镜 ≥ 1、≤ 30）
  let durationAdjusted = false
  const sum = shots.reduce((a, s) => a + s.durationSeconds, 0)
  if (sum !== durationSeconds) {
    const diff = durationSeconds - sum
    if (Math.abs(diff) > shots.length) return fail(`shots 时长之和必须等于 durationSeconds（当前合计 ${sum} 秒，目标 ${durationSeconds} 秒）`)
    let left = Math.abs(diff)
    const step = Math.sign(diff)
    let guard = 0
    while (left > 0 && guard++ < 1000) {
      const order = [...shots].sort((a, b) => (step < 0 ? b.durationSeconds - a.durationSeconds : a.durationSeconds - b.durationSeconds))
      const target = step < 0 ? order.find(s => s.durationSeconds > SHOT_LIMITS.minShotSeconds) : order.find(s => s.durationSeconds < SHOT_LIMITS.maxShotSeconds)
      if (!target) break
      target.durationSeconds += step
      left--
    }
    if (left > 0) return fail(`shots 时长之和必须等于 durationSeconds（当前合计 ${sum} 秒，目标 ${durationSeconds} 秒）`)
    durationAdjusted = true
    warnings.push(`镜头时长已自动调整为合计 ${durationSeconds} 秒`)
  }
  const total = shots.reduce((a, s) => a + s.durationSeconds, 0)
  if (total < SHOT_LIMITS.minTotalSeconds || total > SHOT_LIMITS.maxTotalSeconds) return fail(AI_VIDEO_MESSAGES.shotsTotal)

  const dupIndex = previous.findIndex(p => p.replace(/\s/g, '') === contentTextV.replace(/\s/g, ''))
  if (dupIndex >= 0) return fail(`contentText 与已生成的第 ${dupIndex + 1} 个方案完全相同，请换切入角度重写`)

  // 词数只给 warning（与原版同格式），不失败
  const words = countEnglishWords(narrationText)
  const range = narrationWordRange(durationSeconds)
  if (words < range.min || words > range.max) warnings.push(`narrationText 英文词数为 ${words}，建议范围 ${range.min}～${range.max}`)
  if (lenientJson) warnings.push('模型输出带有多余文本，已提取其中的 JSON')

  return { ok: true, candidate: { contentText: contentTextV, narrationText, shots, warnings }, renumbered, durationAdjusted, lenientJson, wordCount: words }
}

// ------------------------------------------------------------------ 生成

export interface CallRecord { index: number; callNo: number; angle: string; ok: boolean; error?: string; durationMs: number; raw: string; model: string }

export interface GenerateInput {
  dramaInfo: string
  referencePreRolls: string[]
  count: number
  durationSeconds: number
  /** 返回 true 时停止（任务已取消） */
  shouldStop?: () => Promise<boolean>
  /** 每次模型调用后回调（写 Attempt） */
  onCall?: (r: CallRecord) => Promise<void>
  /** 每个候选完成后回调（续租、更新进度） */
  onCandidate?: (stat: CandidateStat, done: number) => Promise<void>
  /** 角度池起点（默认 0） */
  angleOffset?: number
}

export interface GenerateOutput { candidates: GeneratedCandidate[]; stats: CandidateStat[]; actualModel: string; promptVersion: string; totalMs: number }

export async function generatePreRollCandidates(input: GenerateInput): Promise<GenerateOutput> {
  const d = input.durationSeconds
  const n = targetShotCount(d)
  const range = narrationWordRange(d)
  const started = Date.now()
  const candidates: GeneratedCandidate[] = []
  const stats: CandidateStat[] = []
  let actualModel = modelName('creative')
  for (let i = 0; i < input.count; i++) {
    if (input.shouldStop && await input.shouldStop()) throw new TextGenerationError('CANCELED', '任务已取消', stats)
    const angle = ANGLE_POOL[((input.angleOffset ?? 0) + i) % ANGLE_POOL.length]!
    const stat: CandidateStat = { index: i, angle: angle.key, calls: 0, repairs: 0, autoFixes: { renumbered: false, durationAdjusted: false }, durationMs: 0, passed: false, errors: [], warnings: [] }
    stats.push(stat)
    const t0 = Date.now()
    const messages: BaseMessage[] = [
      new SystemMessage(PRE_ROLL_TEXT_SYSTEM),
      new HumanMessage(buildPreRollTextUser({ dramaInfo: input.dramaInfo, referencePreRolls: input.referencePreRolls, durationSeconds: d, targetShotCount: n, narrationMinWords: range.min, narrationMaxWords: range.max, angle, avoid: candidates.map(c => c.contentText) }))
    ]
    let result: ParseResult | null = null
    // 修复重试仍然结构不对（模型把候选的某一层剥掉、只吐一个镜头等）时，整体重来一次：基于上一次错误输出继续「修」反而越修越偏
    const base = [...messages]
    let restarts = 0
    let repairsUsed = 0
    for (let call = 0; call <= MAX_REPAIRS + 1; call++) {
      if (call > 0 && input.shouldStop && await input.shouldStop()) throw new TextGenerationError('CANCELED', '任务已取消', stats)
      const c0 = Date.now()
      let text = ''
      try {
        const out = await invokeJson(messages)
        text = out.text
        actualModel = out.model
      } catch (e) {
        stat.calls++
        stat.durationMs = Date.now() - t0
        await input.onCall?.({ index: i, callNo: call + 1, angle: angle.key, ok: false, error: (e as Error).message.slice(0, 300), durationMs: Date.now() - c0, raw: '', model: actualModel })
        if (isLlmUnavailable(e)) throw new TextGenerationError('LLM_UNAVAILABLE', '本地模型服务暂不可用，请检查 Ollama 后重试', stats)
        throw new TextGenerationError('TEXT_COMPLETE_FAILED', `文本生成失败：${(e as Error).message.slice(0, 200)}`, stats)
      }
      stat.calls++
      result = parseCandidateOutput(text, d, candidates.map(c => c.contentText))
      await input.onCall?.({ index: i, callNo: call + 1, angle: angle.key, ok: result.ok, error: result.ok ? undefined : result.error, durationMs: Date.now() - c0, raw: text.slice(0, 6000), model: actualModel })
      if (result.ok) break
      stat.errors.push(result.error)
      if (repairsUsed > 0 && restarts === 0 && STRUCTURE_ERROR_RE.test(result.error)) {
        restarts++
        messages.length = 0
        messages.push(...base)
        continue
      }
      if (repairsUsed < MAX_REPAIRS) {
        repairsUsed++
        stat.repairs++
        messages.push(new AIMessage(text.slice(0, 6000) || '（空输出）'), new HumanMessage(buildRepairUser(result.error, { targetShotCount: n, durationSeconds: d, narrationMinWords: range.min, narrationMaxWords: range.max })))
      } else break
    }
    stat.durationMs = Date.now() - t0
    if (!result || !result.ok) {
      throw new TextGenerationError('LLM_RESPONSE_INVALID', `前贴文本候选结构校验失败: ${stat.errors[0] ?? '未知错误'}`, stats)
    }
    stat.passed = true
    stat.autoFixes = { renumbered: result.renumbered, durationAdjusted: result.durationAdjusted }
    stat.warnings = result.candidate.warnings
    stat.wordCount = result.wordCount
    candidates.push(result.candidate)
    await input.onCandidate?.(stat, candidates.length)
  }
  return { candidates, stats, actualModel, promptVersion: PRE_ROLL_TEXT_PROMPT_VERSION, totalMs: Date.now() - started }
}
