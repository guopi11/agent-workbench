/**
 * 轻加工编辑器的数据模型工具（纯函数，不依赖 Vue）：默认样式、ID、时间换算、切点。
 * 类型以 shared/lightedit.ts 为准；原版散落在 index.vue 的工厂函数集中到这里。
 */
import {
  DEFAULT_FONT,
  LIGHTEDIT_LIMITS,
  SUBTITLE_FONT,
  TEXT_BASE_HEIGHT,
  TRANSITION_KEYS,
  transitionMaxDuration
} from '../../../shared/lightedit'
import type {
  BgmClip,
  EditorState,
  ImageClip,
  MosaicClip,
  OutputResolution,
  TextAnimation,
  TextBackgroundStyle,
  TextClip,
  TextShadowStyle,
  TextStrokeStyle,
  TransitionClip,
  TransitionType,
  VideoSegment
} from '../../../shared/lightedit'

/** 编辑器里的时间线内容（撤销快照、草稿、editorState 共用这一组） */
export interface TimelineContent {
  videoSegments: VideoSegment[]
  textClips: TextClip[]
  imageClips: ImageClip[]
  mosaicClips: MosaicClip[]
  bgmClips: BgmClip[]
  vocalsClips: BgmClip[]
  transitionClips: TransitionClip[]
}

export function emptyContent(): TimelineContent {
  return { videoSegments: [], textClips: [], imageClips: [], mosaicClips: [], bgmClips: [], vocalsClips: [], transitionClips: [] }
}

/** 深拷贝（时间线内容只有 JSON 数据） */
export function clone<T>(v: T): T {
  return v === undefined ? v : JSON.parse(JSON.stringify(v))
}

// ------------------------------------------------------------------ ID

let idSeq = 0
/** 视频片段数字 ID：Date.now() 起递增，同一毫秒内也不撞号 */
export function newSegmentId(existing: Iterable<number> = []): number {
  let max = 0
  for (const id of existing) if (id > max) max = id
  const next = Math.max(Date.now(), max + 1, idSeq + 1)
  idSeq = next
  return next
}
let strSeq = 0
export function newClipId(prefix: string): string {
  strSeq += 1
  return `${prefix}-${Date.now().toString(36)}-${strSeq}`
}

/** 插入 / 粘贴 / 恢复时把重复的片段 ID 换掉（原版 withUniqueSegmentIds） */
export function withUniqueSegmentIds(list: VideoSegment[], taken: Iterable<number> = []): VideoSegment[] {
  const used = new Set<number>(taken)
  return list.map(seg => {
    if (!used.has(seg.id) && Number.isFinite(seg.id)) {
      used.add(seg.id)
      return seg
    }
    const id = newSegmentId(used)
    used.add(id)
    return { ...seg, id }
  })
}

// ------------------------------------------------------------------ 默认样式

export function createDefaultStroke(): TextStrokeStyle {
  return { enabled: false, color: '#000000', opacity: 100, width: LIGHTEDIT_LIMITS.stroke.defaultWidth }
}
export function createDefaultShadow(): TextShadowStyle {
  const s = LIGHTEDIT_LIMITS.shadow
  return { enabled: false, color: '#000000', opacity: s.defaultOpacity, distance: s.defaultDistance, angle: s.defaultAngle, blur: s.defaultBlur }
}
export function createDefaultBackground(): TextBackgroundStyle {
  const b = LIGHTEDIT_LIMITS.background
  return { enabled: false, color: '#000000', opacity: b.defaultOpacity, radius: 0, widthPercent: b.defaultWidthPercent, heightPx: b.defaultHeightPx }
}
export function createDefaultAnimation(): TextAnimation {
  return { in: 'none', inDuration: 0.5, out: 'none', outDuration: 0.5 }
}

/** 新建文字（原版 handleAddText）：时间铺满整片；框 x5 y12 w90；高按字号 */
export function createTextClip(content: string, row: number, overrides: Partial<TextClip> = {}): TextClip {
  const fontSize = overrides.fontSize ?? LIGHTEDIT_LIMITS.fontSize.default
  return {
    id: newClipId('text'),
    content,
    startPercent: 0,
    widthPercent: 100,
    font: DEFAULT_FONT,
    fontSize,
    fontColor: '#FFFFFF',
    fontOpacity: 100,
    letterSpacing: 0,
    lineSpacing: 0,
    align: 'Left',
    bold: false,
    underline: false,
    italic: false,
    stroke: createDefaultStroke(),
    shadow: createDefaultShadow(),
    background: createDefaultBackground(),
    animation: createDefaultAnimation(),
    flowerText: '',
    region: { x: 5, y: 12, w: 90, h: Math.min(20, Math.max(5, (fontSize / TEXT_BASE_HEIGHT) * 100)) },
    row,
    ...overrides
  }
}

/** 识别字幕默认样式（原版 SUBTITLE_STYLE / SUBTITLE_REGION / createSubtitleClip） */
export const SUBTITLE_STYLE = { font: SUBTITLE_FONT, fontSize: 15, fontColor: '#FFFFFF', bold: true, align: 'Center' as const, strokeColor: '#000000', strokeWidth: 1 }
export const SUBTITLE_REGION = { x: 10, y: 70, w: 80 }

export function createSubtitleClip(text: string, startPercent: number, widthPercent: number, row: number): TextClip {
  return createTextClip(text, row, {
    id: newClipId('subtitle'),
    startPercent,
    widthPercent,
    font: SUBTITLE_STYLE.font,
    fontSize: SUBTITLE_STYLE.fontSize,
    fontColor: SUBTITLE_STYLE.fontColor,
    align: SUBTITLE_STYLE.align,
    bold: SUBTITLE_STYLE.bold,
    stroke: { enabled: true, color: SUBTITLE_STYLE.strokeColor, opacity: 100, width: SUBTITLE_STYLE.strokeWidth },
    region: { ...SUBTITLE_REGION, h: Math.min(20, Math.max(5, (SUBTITLE_STYLE.fontSize / TEXT_BASE_HEIGHT) * 100)) },
    subtitle: { text }
  })
}

// ------------------------------------------------------------------ 颜色 / 样式

export function hexToRgba(hex: string, alpha: number): string {
  const h = (hex || '#000000').replace('#', '')
  const full = h.length === 3 ? h.split('').map(c => c + c).join('') : h
  const r = Number.parseInt(full.slice(0, 2), 16) || 0
  const g = Number.parseInt(full.slice(2, 4), 16) || 0
  const b = Number.parseInt(full.slice(4, 6), 16) || 0
  const a = Math.max(0, Math.min(1, alpha))
  return `rgba(${r}, ${g}, ${b}, ${a})`
}

/** 阴影 → CSS text-shadow（dx = cos(角度)·距离，dy = sin(角度)·距离），scale 把 px@480 换到实际像素 */
export function buildTextShadowCss(shadow: TextShadowStyle | undefined, scale = 1): string {
  if (!shadow?.enabled) return ''
  const rad = (shadow.angle * Math.PI) / 180
  const dx = Math.cos(rad) * shadow.distance * scale
  const dy = Math.sin(rad) * shadow.distance * scale
  return `${dx.toFixed(1)}px ${dy.toFixed(1)}px ${(shadow.blur * scale).toFixed(1)}px ${hexToRgba(shadow.color, shadow.opacity / 100)}`
}

export function buildTextStrokeCss(stroke: TextStrokeStyle | undefined, scale = 1): string | undefined {
  if (!stroke?.enabled || !(stroke.width > 0)) return undefined
  return `${stroke.width * scale}px ${hexToRgba(stroke.color, (stroke.opacity ?? 100) / 100)}`
}

// ------------------------------------------------------------------ 时间

export function segmentOffsets(segments: Pick<VideoSegment, 'duration'>[]): number[] {
  let acc = 0
  return segments.map(s => {
    const o = acc
    acc += s.duration
    return o
  })
}

export function round(v: number, digits: number): number {
  const f = 10 ** digits
  return Math.round(v * f) / f
}

export function pctToSec(p: number, total: number) {
  return (p / 100) * total
}
export function secToPct(s: number, total: number) {
  return total > 0 ? (s / total) * 100 : 0
}

/** 找到时间线上 t 秒所在的视频片段（落在接缝上归后一段，最后一段含结尾） */
export function locateSegment(segments: VideoSegment[], t: number): { index: number; local: number } | null {
  if (!segments.length) return null
  const offsets = segmentOffsets(segments)
  for (let i = 0; i < segments.length; i += 1) {
    const end = offsets[i]! + segments[i]!.duration
    if (t < end - 1e-6 || i === segments.length - 1) return { index: i, local: Math.max(0, Math.min(segments[i]!.duration, t - offsets[i]!)) }
  }
  return null
}

/** 切点（派生数据，原版 VideoBoundary） */
export interface VideoBoundary {
  id: number
  index: number
  left: VideoSegment
  right: VideoSegment
  time: number
  maxDuration: number
  transition: TransitionClip | null
}

export function buildBoundaries(segments: VideoSegment[], transitions: TransitionClip[]): VideoBoundary[] {
  const offsets = segmentOffsets(segments)
  const map = new Map(transitions.map(t => [t.rightSegId, t]))
  const out: VideoBoundary[] = []
  for (let i = 1; i < segments.length; i += 1) {
    const left = segments[i - 1]!
    const right = segments[i]!
    const maxDuration = transitionMaxDuration(left, right)
    const raw = map.get(right.id) ?? null
    const transition = raw && maxDuration >= LIGHTEDIT_LIMITS.transition.min
      ? { ...raw, duration: Math.min(raw.duration, maxDuration) }
      : null
    out.push({ id: right.id, index: i, left, right, time: offsets[i]!, maxDuration, transition })
  }
  return out
}

/** 只保留切点还在、类型合法的转场，并按当前上限夹紧（原版 resolvedTransitions） */
export function resolveTransitions(segments: VideoSegment[], transitions: TransitionClip[]): TransitionClip[] {
  return buildBoundaries(segments, transitions).flatMap(b => (b.transition ? [b.transition] : []))
}

export function isTransitionType(v: unknown): v is TransitionType {
  return typeof v === 'string' && (TRANSITION_KEYS as string[]).includes(v)
}

export function clampTransitionDuration(value: number, max: number = LIGHTEDIT_LIMITS.transition.max): number {
  const { min } = LIGHTEDIT_LIMITS.transition
  const upper = Math.max(min, Math.min(LIGHTEDIT_LIMITS.transition.max, max))
  return Number.parseFloat(Math.min(Math.max(value, min), upper).toFixed(1))
}

// ------------------------------------------------------------------ editorState

export function toEditorState(content: TimelineContent, meta: {
  recreateProjectId: number
  shortPlayCode?: string
  shortPlayName?: string
  outputResolution: OutputResolution
  videoResolution?: { w: number; h: number }
  importedVideos?: EditorState['importedVideos']
  importedVideoSeq?: number
  episodeFrom?: number
  episodeTo?: number
}): EditorState {
  return { version: 1, savedAt: Date.now(), ...meta, ...clone(content) }
}

/**
 * 读取 editorState / 草稿：缺字段补空数组、清洗非法转场 key、视频片段补 duration。
 * 返回 null 表示不可用（版本不认识、没有视频轨）。
 */
export function contentFromEditorState(raw: unknown): (TimelineContent & { outputResolution?: OutputResolution; meta: Partial<EditorState> }) | null {
  if (!raw || typeof raw !== 'object') return null
  const s = raw as Partial<EditorState>
  if (s.version !== undefined && s.version !== 1) return null
  const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? clone(v as T[]) : [])
  const videoSegments = arr<VideoSegment>(s.videoSegments)
    .filter(seg => seg && typeof seg.videoUrl === 'string' && Number.isFinite(seg.startTime) && Number.isFinite(seg.endTime) && seg.endTime > seg.startTime)
    .map(seg => ({ ...seg, duration: round(seg.endTime - seg.startTime, 3), volume: Number.isFinite(seg.volume) ? seg.volume : 100, maxDuration: seg.maxDuration > 0 ? seg.maxDuration : seg.endTime }))
  if (!videoSegments.length) return null
  return {
    videoSegments,
    textClips: arr<TextClip>(s.textClips),
    imageClips: arr<ImageClip>(s.imageClips),
    mosaicClips: arr<MosaicClip>(s.mosaicClips),
    bgmClips: arr<BgmClip>(s.bgmClips),
    vocalsClips: arr<BgmClip>(s.vocalsClips),
    transitionClips: arr<TransitionClip>(s.transitionClips).filter(t => isTransitionType(t.type)),
    outputResolution: s.outputResolution === 720 ? 720 : 1080,
    meta: s
  }
}
