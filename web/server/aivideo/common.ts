/**
 * AI 视频公共工具：业务错误、canonical hash、镜头校验（AiVideoShotValidator 等价实现）、英文词数、URL 校验、mock 判定。
 */
import { createHash } from 'node:crypto'
import { AI_VIDEO_MESSAGES, ENGLISH_WORD_RE, MOCK_FAIL_KEYWORD, MOCK_FAIL_ONCE_KEYWORD, SHOT_LIMITS, type Shot } from '#shared/aivideo'

// ------------------------------------------------------------------ 错误

/** 400 业务校验错误（文案与原版一致，前端错误映射可复用） */
export function bad(message: string, statusCode = 400): never {
  throw createError({ statusCode, statusMessage: message, message })
}

/** 任务不存在与无权统一 404 */
export function notFound(message: string = AI_VIDEO_MESSAGES.notFound): never {
  throw createError({ statusCode: 404, statusMessage: message, message })
}

// ------------------------------------------------------------------ canonical hash

/** 去 null / undefined、键排序后的 JSON（数组保持顺序） */
export function canonicalJson(v: unknown): string {
  const norm = (x: unknown): unknown => {
    if (Array.isArray(x)) return x.map(norm)
    if (x && typeof x === 'object') {
      const out: Record<string, unknown> = {}
      for (const k of Object.keys(x as Record<string, unknown>).sort()) {
        const val = (x as Record<string, unknown>)[k]
        if (val === null || val === undefined) continue
        out[k] = norm(val)
      }
      return out
    }
    return x
  }
  return JSON.stringify(norm(v))
}

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex')

// ------------------------------------------------------------------ 镜头

export function countEnglishWords(text: string | null | undefined): number {
  return (text ?? '').match(ENGLISH_WORD_RE)?.length ?? 0
}

const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v)

function optionalText(v: unknown, field: string): string | null {
  if (v === null || v === undefined) return null
  if (typeof v !== 'string') bad(AI_VIDEO_MESSAGES.fieldLength(field, SHOT_LIMITS.optionalFieldMax))
  const t = v.trim()
  if (!t) return null
  if (t.length > SHOT_LIMITS.optionalFieldMax) bad(AI_VIDEO_MESSAGES.fieldLength(field, SHOT_LIMITS.optionalFieldMax))
  return t
}

function requiredText(v: unknown, field: string, max: number): string {
  if (typeof v !== 'string' || !v.trim() || v.trim().length > max) bad(AI_VIDEO_MESSAGES.fieldLength(field, max))
  return v.trim()
}

/**
 * 镜头数组校验（原 AiVideoShotValidator.validate）：1~15 镜、shotNo 从 1 连续、单镜 1~30、长度限制、总时长 4~30，
 * 传了 expectedDuration 时总和必须相等。返回规范化后的镜头（trim、空白可选字段为 null）。
 */
export function validateShots(raw: unknown, expectedDuration?: number): Shot[] {
  if (!Array.isArray(raw) || raw.length < SHOT_LIMITS.minShots || raw.length > SHOT_LIMITS.maxShots) bad(AI_VIDEO_MESSAGES.shotCount)
  const shots: Shot[] = raw.map((s, i) => {
    if (!s || typeof s !== 'object') bad(`shots[${i}] 必须是对象`)
    const o = s as Record<string, unknown>
    if (!isInt(o.shotNo) || o.shotNo !== i + 1) bad(AI_VIDEO_MESSAGES.shotNo)
    if (!isInt(o.durationSeconds) || o.durationSeconds < SHOT_LIMITS.minShotSeconds || o.durationSeconds > SHOT_LIMITS.maxShotSeconds) bad(AI_VIDEO_MESSAGES.shotDuration)
    return {
      shotNo: o.shotNo,
      shotSize: requiredText(o.shotSize, `shots[${i}].shotSize`, SHOT_LIMITS.shotSizeMax),
      cameraMovement: requiredText(o.cameraMovement, `shots[${i}].cameraMovement`, SHOT_LIMITS.cameraMovementMax),
      durationSeconds: o.durationSeconds,
      visualContent: requiredText(o.visualContent, `shots[${i}].visualContent`, SHOT_LIMITS.visualContentMax),
      dialogueNarration: optionalText(o.dialogueNarration, `shots[${i}].dialogueNarration`),
      soundBgm: optionalText(o.soundBgm, `shots[${i}].soundBgm`),
      notes: optionalText(o.notes, `shots[${i}].notes`)
    }
  })
  const total = shots.reduce((a, s) => a + s.durationSeconds, 0)
  if (total < SHOT_LIMITS.minTotalSeconds || total > SHOT_LIMITS.maxTotalSeconds) bad(AI_VIDEO_MESSAGES.shotsTotal)
  if (expectedDuration !== undefined && total !== expectedDuration) bad(AI_VIDEO_MESSAGES.shotsSum)
  return shots
}

// ------------------------------------------------------------------ URL

/** 稳定 URL：http(s)，不带 user-info / query / fragment；本站 /media/ 相对地址也接受 */
export function isStableMediaUrl(url: string): boolean {
  if (/^\/media\/[^?#]+$/.test(url)) return true
  try {
    const u = new URL(url)
    return (u.protocol === 'http:' || u.protocol === 'https:') && !u.username && !u.password && !u.search && !u.hash && url.length <= 2048
  } catch { return false }
}

export function isHttpsUrl(url: string): boolean {
  try {
    const u = new URL(url)
    return u.protocol === 'https:' && !u.username && !u.password && !u.search && !u.hash
  } catch { return false }
}

// ------------------------------------------------------------------ mock 约定

/**
 * mock 成败判定：
 * - 文本含「失败测试」→ 每次都失败；
 * - 文本含「失败一次」→ 只有第 1 个候选 / 分片（itemIndex = 0，无 item 的能力视为 0）的第 1 次尝试失败，重试即成功。
 */
export function mockShouldFail(texts: Array<string | null | undefined>, attemptNo: number, itemIndex = 0): false | 'always' | 'once' {
  const all = texts.filter(Boolean).join('\n')
  if (all.includes(MOCK_FAIL_KEYWORD)) return 'always'
  if (all.includes(MOCK_FAIL_ONCE_KEYWORD) && attemptNo === 1 && itemIndex === 0) return 'once'
  return false
}

/** 按 key 算固定的模拟耗时（同 generate.ts 的 mockDuration） */
export function mockDuration(key: string, [a, b]: readonly [number, number]) {
  if (b <= a) return a
  let h = 0
  for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return a + (h % (b - a))
}

/** yyyyMMdd（UTC+8） */
export function cnDate(d = new Date()): string {
  const t = new Date(d.getTime() + 8 * 3600_000)
  return `${t.getUTCFullYear()}${String(t.getUTCMonth() + 1).padStart(2, '0')}${String(t.getUTCDate()).padStart(2, '0')}`
}

/** MMdd HH:mm（UTC+8） */
export function cnMinute(d = new Date()): string {
  const t = new Date(d.getTime() + 8 * 3600_000)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(t.getUTCMonth() + 1)}${p(t.getUTCDate())} ${p(t.getUTCHours())}:${p(t.getUTCMinutes())}`
}

export const safeDecode = (s: string | null | undefined) => {
  if (!s) return ''
  try { return decodeURIComponent(s) } catch { return s }
}

export const idStr = (id: number | bigint | null | undefined) => (id === null || id === undefined ? null : String(id))

/** 解析正整数字符串 ID；不合法返回 null */
export function parseId(v: unknown): number | null {
  const s = typeof v === 'number' ? String(v) : typeof v === 'string' ? v.trim() : ''
  if (!/^\d{1,10}$/.test(s)) return null
  const n = Number(s)
  return n > 0 && n <= 2147483647 ? n : null
}
