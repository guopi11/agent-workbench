/**
 * 六项能力的创建参数校验（原 AiVideoTaskServiceImpl / SeedanceVideoTaskCreator 的服务端校验，文案与原版一致）。
 * 返回规范化后的 payload：进 requestHash，也是任务快照的基础（Seedance 的引用在 creators.ts 里再解析冻结）。
 */
import {
  AI_VIDEO_MESSAGES, DEFAULT_PRE_ROLL_TEXT_MODEL, DEFAULT_SEEDANCE_MODEL, PRE_ROLL_TEXT_MODELS, REQUEST_ID_MAX, SEEDANCE_LIMITS, SEEDANCE_MODEL_ALIAS, SEEDANCE_MODELS,
  SEEDANCE_VOICES, TENCENT_NARRATION_LIMITS, seedanceMaxDuration, type BlankDensity, type Shot
} from '#shared/aivideo'
import { bad, isHttpsUrl, isStableMediaUrl, validateShots } from './common'

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v)

export function requireBody(body: unknown): Obj {
  if (!isObj(body)) bad('请求参数无效')
  return body
}

export function readRequestId(body: Obj): string {
  const v = body.requestId
  if (typeof v !== 'string' || !v.trim()) bad('requestId 不能为空')
  if (v.trim().length > REQUEST_ID_MAX) bad(`requestId 长度不能超过 ${REQUEST_ID_MAX}`)
  return v.trim()
}

/** 可选文本：trim 后空视为 null；超长报「{field} 长度不能超过 N」 */
function optText(v: unknown, field: string, max: number, trim = true): string | null {
  if (v === undefined || v === null) return null
  if (typeof v !== 'string') bad(`${field} 必须是字符串`)
  const t = trim ? v.trim() : v
  if (!t.trim()) return null
  if (t.length > max) bad(`${field} 长度不能超过 ${max}`)
  return t
}

// ------------------------------------------------------------------ 1. PRE_ROLL_TEXT

export interface PreRollTextPayload { model: string; dramaInfo: string; referencePreRolls: string[]; count: number; durationSeconds: number }

export function validatePreRollText(b: Obj): PreRollTextPayload {
  const model = b.model === undefined || b.model === null ? DEFAULT_PRE_ROLL_TEXT_MODEL : b.model
  if (typeof model !== 'string' || !(PRE_ROLL_TEXT_MODELS as readonly string[]).includes(model)) bad(`model 不在支持列表中：${String(model)}`)
  if (typeof b.dramaInfo !== 'string' || !b.dramaInfo.trim()) bad(AI_VIDEO_MESSAGES.dramaInfo)
  if (b.dramaInfo.trim().length > 10000) bad('dramaInfo 长度不能超过 10000')
  const refs = b.referencePreRolls
  if (!Array.isArray(refs) || !refs.length || refs.some(r => typeof r !== 'string' || !r.trim())) bad(AI_VIDEO_MESSAGES.referencePreRolls)
  const count = b.count === undefined || b.count === null ? 5 : b.count
  if (!isInt(count) || count < 5 || count > 8) bad(AI_VIDEO_MESSAGES.countText)
  const d = b.durationSeconds === undefined || b.durationSeconds === null ? 15 : b.durationSeconds
  if (!isInt(d) || d < 4 || d > 30) bad(AI_VIDEO_MESSAGES.duration)
  return { model, dramaInfo: b.dramaInfo.trim(), referencePreRolls: (refs as string[]).map(r => r.trim()), count, durationSeconds: d }
}

// ------------------------------------------------------------------ 2. STORYBOARD_IMAGE

export interface StoryboardPayload { shots: Shot[]; requirements: string | null; count: number }

export function validateStoryboard(b: Obj): StoryboardPayload {
  const shots = validateShots(b.shots)
  const requirements = optText(b.requirements, 'requirements', 5000)
  const count = b.count === undefined || b.count === null ? 3 : b.count
  if (!isInt(count) || count < 1 || count > 8) bad(AI_VIDEO_MESSAGES.countImage)
  return { shots, requirements, count }
}

// ------------------------------------------------------------------ 3. SEEDANCE_VIDEO

export type SeedanceImageRefInput =
  | { kind: 'asset'; assetId: string; description: string | null }
  | { kind: 'url'; url: string; description: string | null }
  | { kind: 'storyboard'; sourceImageTaskId: string; sourceImageItemId: string; description: string | null }
  | { kind: 'portrait'; virtualPortraitId: string; description: string | null }
export type SeedanceVideoRefInput = Exclude<SeedanceImageRefInput, { kind: 'storyboard' }>

export interface SeedancePayload {
  model: string; shots: Shot[]; narrationText: string | null; voiceStyle: string | null; voiceId: string | null; requirements: string | null; durationSeconds: number
  referenceImages: SeedanceImageRefInput[]; referenceVideos: SeedanceVideoRefInput[]
}

function normDescription(v: unknown, field: string): string | null {
  if (v === undefined || v === null) return null
  if (typeof v !== 'string') bad(AI_VIDEO_MESSAGES.refDescription(field))
  const t = v.replace(/\s+/g, ' ').trim()
  if (!t) return null
  if (t.length > SEEDANCE_LIMITS.descriptionMax) bad(AI_VIDEO_MESSAGES.refDescription(field))
  return t
}

const idLike = (v: unknown) => (typeof v === 'string' && /^\d{1,10}$/.test(v.trim())) || (typeof v === 'number' && Number.isInteger(v) && v > 0)
const present = (v: unknown) => v !== undefined && v !== null && v !== ''

function parseRef(raw: unknown, field: string, i: number, allowStoryboard: boolean): SeedanceImageRefInput {
  if (!isObj(raw)) bad(`${field} 不能为空`)
  if ('providerAssetId' in raw) bad(`${field}.providerAssetId 为内部字段，客户端禁止传入`)
  const description = normDescription(raw.description, field)
  const hasAsset = present(raw.assetId)
  const hasUrl = present(raw.url)
  const hasTask = present(raw.sourceImageTaskId) || present(raw.sourceImageItemId)
  const hasPortrait = present(raw.virtualPortraitId)
  const n = [hasAsset, hasUrl, hasTask && allowStoryboard, hasPortrait].filter(Boolean).length
  const sourceMsg = allowStoryboard ? AI_VIDEO_MESSAGES.refImageSource(i) : `referenceVideos[${i}] 必须且只能提供 assetId、url 或 virtualPortraitId 之一`
  if (n !== 1 || (hasTask && !allowStoryboard)) bad(sourceMsg)
  if (hasAsset) {
    if (!idLike(raw.assetId)) bad(sourceMsg)
    return { kind: 'asset', assetId: String(raw.assetId).trim(), description }
  }
  if (hasUrl) {
    if (typeof raw.url !== 'string') bad(sourceMsg)
    if (raw.url.length > SEEDANCE_LIMITS.urlMax) bad(`${field}.url 长度不能超过 ${SEEDANCE_LIMITS.urlMax}`)
    if (!isHttpsUrl(raw.url)) bad(AI_VIDEO_MESSAGES.refHttps(field))
    return { kind: 'url', url: raw.url, description }
  }
  if (hasTask) {
    if (!idLike(raw.sourceImageTaskId) || !idLike(raw.sourceImageItemId)) bad(sourceMsg)
    return { kind: 'storyboard', sourceImageTaskId: String(raw.sourceImageTaskId).trim(), sourceImageItemId: String(raw.sourceImageItemId).trim(), description }
  }
  if (!idLike(raw.virtualPortraitId)) bad(sourceMsg)
  return { kind: 'portrait', virtualPortraitId: String(raw.virtualPortraitId).trim(), description }
}

export function normalizeSeedanceModel(v: unknown): string {
  if (v === undefined || v === null || v === '') return DEFAULT_SEEDANCE_MODEL
  if (typeof v !== 'string') bad('Seedance model 不合法')
  const m = SEEDANCE_MODEL_ALIAS[v] ?? v
  if (!(SEEDANCE_MODELS as readonly string[]).includes(m)) bad(`Seedance model 不在支持列表中：${v}`)
  return m
}

export function validateSeedance(b: Obj): SeedancePayload {
  const model = normalizeSeedanceModel(b.model)
  const max = seedanceMaxDuration(model)
  const d = b.durationSeconds === undefined || b.durationSeconds === null ? 15 : b.durationSeconds
  if (!isInt(d) || d < 4 || d > max) bad(AI_VIDEO_MESSAGES.seedanceDuration(model, max))
  const shots = validateShots(b.shots, d)
  const narrationText = optText(b.narrationText, 'narrationText', SEEDANCE_LIMITS.narrationMax)
  // voiceStyle 原文直传，不 trim
  let voiceStyle: string | null = null
  if (b.voiceStyle !== undefined && b.voiceStyle !== null && b.voiceStyle !== '') {
    if (typeof b.voiceStyle !== 'string') bad('voiceStyle 必须是字符串')
    if (b.voiceStyle.length > SEEDANCE_LIMITS.voiceStyleMax) bad(`voiceStyle 长度不能超过 ${SEEDANCE_LIMITS.voiceStyleMax}`)
    voiceStyle = b.voiceStyle
  }
  let voiceId: string | null = null
  if (present(b.voiceId)) {
    if (typeof b.voiceId !== 'string' || !SEEDANCE_VOICES.some(v => v.voiceId === b.voiceId)) bad(`voiceId 不在支持列表中：${String(b.voiceId)}`)
    voiceId = b.voiceId
  }
  const requirements = optText(b.requirements, 'requirements', SEEDANCE_LIMITS.requirementsMax)
  const imgs = b.referenceImages ?? []
  const vids = b.referenceVideos ?? []
  if (!Array.isArray(imgs) || !Array.isArray(vids)) bad('referenceImages / referenceVideos 必须是数组')
  if (imgs.length > SEEDANCE_LIMITS.maxReferenceImages || vids.length > SEEDANCE_LIMITS.maxReferenceVideos) bad(AI_VIDEO_MESSAGES.refCount)
  const referenceImages = imgs.map((r, i) => parseRef(r, `referenceImages[${i}]`, i, true))
  const referenceVideos = vids.map((r, i) => parseRef(r, `referenceVideos[${i}]`, i, false) as SeedanceVideoRefInput)
  if (referenceImages.length + referenceVideos.length + (voiceId ? 1 : 0) > SEEDANCE_LIMITS.maxReferenceFiles) bad(AI_VIDEO_MESSAGES.refTotal)
  if (voiceId && referenceImages.length + referenceVideos.length === 0) bad(AI_VIDEO_MESSAGES.voiceOnly)
  return { model, shots, narrationText, voiceStyle, voiceId, requirements, durationSeconds: d, referenceImages, referenceVideos }
}

// ------------------------------------------------------------------ MediaInput

export type MediaInputPayload = { assetId: string } | { url: string }

export function parseMediaInput(v: unknown, prefix = ''): MediaInputPayload {
  const msg = (m: string) => (prefix ? `${prefix} ${m}` : m)
  if (!isObj(v)) bad(msg(AI_VIDEO_MESSAGES.mediaInput))
  const hasAsset = present(v.assetId)
  const hasUrl = present(v.url)
  if (hasAsset === hasUrl) bad(msg(AI_VIDEO_MESSAGES.mediaInput))
  if (hasAsset) {
    if (!idLike(v.assetId)) bad(msg(AI_VIDEO_MESSAGES.mediaInput))
    return { assetId: String(v.assetId).trim() }
  }
  if (typeof v.url !== 'string' || !isStableMediaUrl(v.url.trim())) bad(msg(AI_VIDEO_MESSAGES.mediaInputUrl))
  return { url: v.url.trim() }
}

// ------------------------------------------------------------------ 4. VOLCANO_NARRATION

export interface VolcanoPayload { mediaInput: MediaInputPayload; requirements: string | null; blankDensity: BlankDensity }

export function validateVolcano(b: Obj): { payload: VolcanoPayload; probedDurationMs: number | null } {
  const mediaInput = parseMediaInput(b.mediaInput)
  const requirements = optText(b.requirements, 'requirements', 5000)
  let blankDensity: BlankDensity = 'LOW'
  if (present(b.blankDensity)) {
    const v = typeof b.blankDensity === 'string' ? b.blankDensity.toUpperCase() : ''
    if (!['NONE', 'LOW', 'MEDIUM', 'HIGH'].includes(v)) bad(AI_VIDEO_MESSAGES.blankDensity)
    blankDensity = v as BlankDensity
  }
  // 旁路字段：不进 hash
  const p = Number(b.probedDurationMs)
  const probedDurationMs = Number.isFinite(p) && p > 0 ? Math.round(p) : null
  return { payload: { mediaInput, requirements, blankDensity }, probedDurationMs }
}

// ------------------------------------------------------------------ 5. TENCENT_NARRATION

export interface TencentPayload {
  mode: 'auto' | 'script'
  mediaInputs: MediaInputPayload[]
  scriptText: string | null
  requirements: string | null
  eraseOriginalSubtitle: boolean
  outputLanguage: 'en' | 'zh'
  voiceId: string | null
  speed: number
  narrationTimeLimit: number | null
  unordered: 0 | 1
  onlyNarration: 0 | 1
}

const CONTROL_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/

export function validateTencent(b: Obj): TencentPayload {
  const first = parseMediaInput(b.mediaInput)
  const extra = b.additionalMediaInputs ?? []
  if (!Array.isArray(extra)) bad('additionalMediaInputs 必须是数组')
  const mediaInputs = [first, ...extra.map((m, i) => parseMediaInput(m, `additionalMediaInputs[${i}]`))]
  if (mediaInputs.length > TENCENT_NARRATION_LIMITS.maxInputs) bad(AI_VIDEO_MESSAGES.tencentTooMany)
  const keys = new Set<string>()
  for (const m of mediaInputs) {
    const k = 'assetId' in m ? `asset:${m.assetId}` : `url:${m.url}`
    if (keys.has(k)) bad(AI_VIDEO_MESSAGES.tencentDuplicate)
    keys.add(k)
  }
  const script = b.scriptInput
  const mode: 'auto' | 'script' = present(script) ? 'script' : 'auto'
  let scriptText: string | null = null
  if (mode === 'script') {
    if (!isObj(script)) bad('scriptInput 必须是对象')
    if ('assetId' in script) bad('scriptInput.assetId 为内部字段，客户端禁止传入')
    if (typeof script.text !== 'string') bad('scriptInput.text 不能为空')
    const t = script.text.replace(/\r\n?/g, '\n').trim()
    if (!t) bad('scriptInput.text 不能为空')
    if (t.length > TENCENT_NARRATION_LIMITS.scriptMaxChars) bad(`scriptInput.text 长度不能超过 ${TENCENT_NARRATION_LIMITS.scriptMaxChars} 个字符`)
    if (Buffer.byteLength(t, 'utf8') > TENCENT_NARRATION_LIMITS.scriptMaxBytes) bad('scriptInput.text 的 UTF-8 大小不能超过 1 MiB')
    if (CONTROL_RE.test(t)) bad('scriptInput.text 不能包含 \\n、\\t 以外的控制字符')
    if (present(b.requirements) || present(b.narrationTimeLimit)) bad(AI_VIDEO_MESSAGES.scriptNoRequirements)
    if (present(b.unordered)) bad(AI_VIDEO_MESSAGES.scriptNoUnordered)
    scriptText = t
  }
  const requirements = mode === 'auto' ? optText(b.requirements, 'requirements', TENCENT_NARRATION_LIMITS.requirementsMax) : null
  let eraseOriginalSubtitle = true
  if (present(b.eraseOriginalSubtitle)) {
    if (typeof b.eraseOriginalSubtitle !== 'boolean') bad('eraseOriginalSubtitle 必须是布尔值')
    eraseOriginalSubtitle = b.eraseOriginalSubtitle
  }
  let outputLanguage: 'en' | 'zh'
  if (present(b.outputLanguage)) {
    const v = typeof b.outputLanguage === 'string' ? b.outputLanguage.toLowerCase() : ''
    if (v !== 'en' && v !== 'zh') bad(AI_VIDEO_MESSAGES.outputLanguage)
    outputLanguage = v
  } else {
    outputLanguage = mode === 'script' && /[\u3400-\u9fff]/.test(scriptText ?? '') ? 'zh' : 'en'
  }
  const voiceId = optText(b.voiceId, 'voiceId', TENCENT_NARRATION_LIMITS.voiceIdMax)
  let speed = 1.0
  if (present(b.speed)) {
    const s = Number(b.speed)
    if (typeof b.speed === 'boolean' || !Number.isFinite(s) || s < TENCENT_NARRATION_LIMITS.speedMin || s > TENCENT_NARRATION_LIMITS.speedMax) bad(AI_VIDEO_MESSAGES.speed)
    speed = s
  }
  let narrationTimeLimit: number | null = null
  if (mode === 'auto' && present(b.narrationTimeLimit)) {
    if (!isInt(b.narrationTimeLimit) || b.narrationTimeLimit <= 0) bad('narrationTimeLimit 必须为正整数')
    narrationTimeLimit = b.narrationTimeLimit
  }
  let unordered: 0 | 1 = mode === 'script' ? 1 : 0
  if (mode === 'auto' && present(b.unordered)) {
    if (b.unordered !== 0 && b.unordered !== 1) bad('unordered 仅支持 0/1')
    unordered = b.unordered
  }
  let onlyNarration: 0 | 1 = 1
  if (present(b.onlyNarration)) {
    if (b.onlyNarration !== 0 && b.onlyNarration !== 1) bad('onlyNarration 仅支持 0/1')
    onlyNarration = b.onlyNarration
  }
  return { mode, mediaInputs, scriptText, requirements, eraseOriginalSubtitle, outputLanguage, voiceId, speed, narrationTimeLimit, unordered, onlyNarration }
}

// ------------------------------------------------------------------ 6. VOLCANO_SUBTITLE_ERASE

export function validateSubtitleErase(b: Obj): { mediaInput: MediaInputPayload } {
  return { mediaInput: parseMediaInput(b.mediaInput) }
}
