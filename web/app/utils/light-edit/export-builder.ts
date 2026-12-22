/**
 * 导出请求组装与提交前校验（原版 V/index.vue:13546-13860，纯函数部分）。
 * 请求体以 shared/lightedit.ts 的 RecreateExportSubmitReq 为准：
 * - 所有文字都已烘焙成 PNG（调用方传 bakedTexts），放进 pictures，带位置、时间、动画字段；titles 不再使用；
 * - 必须带完整 editorState（含视频轨、人声轨）和 clientRequestId。
 */
import { EXPORT_MESSAGES, LIGHTEDIT_LIMITS, OUTPUT_RESOLUTIONS, volumePercentToGain } from '../../../shared/lightedit'
import type {
  BgmClip,
  EditorState,
  ExportBgmConfig,
  ExportMosaicConfig,
  ExportPictureConfig,
  OutputResolution,
  RecreateExportSegmentRange,
  RecreateExportSubmitReq,
  TextClip,
  VideoSegment
} from '../../../shared/lightedit'
import { getAudioClipVisibleWidth } from './audio-layout'
import { pctToSec, resolveTransitions, round } from './editor-model'
import type { TimelineContent } from './editor-model'
import { clampTextAnimation } from './text-animation'

/** 一条文字烘焙后的 PNG（按输出分辨率烘焙） */
export interface BakedText {
  clipId: string
  url: string
  /** PNG 像素尺寸 */
  width: number
  height: number
  /** 文字框左上角在 PNG 内的位置（px） */
  offsetX: number
  offsetY: number
}

/** 淡入淡出夹紧：每项 ≤ min(10, 时长)，两者之和 ≤ 时长（原版 amk-audio-fade.ts clampFade，3 位小数） */
export function clampFade(fadeIn: number | undefined, fadeOut: number | undefined, duration: number) {
  const max = LIGHTEDIT_LIMITS.fade.max
  const d = Math.max(0, duration)
  const fi = Math.max(0, Math.min(fadeIn ?? 0, max, d))
  const fo = Math.max(0, Math.min(fadeOut ?? 0, max, d - fi))
  return { fadeIn: round(fi, 3), fadeOut: round(fo, 3) }
}

/** 文字 PNG 的动画字段：先按片段时长夹紧；「无」或时长 0 的一侧不传 */
export function buildAnimFields(clip: TextClip, clipDurSec: number): Pick<ExportPictureConfig, 'animIn' | 'animInDuration' | 'animOut' | 'animOutDuration'> {
  const anim = clampTextAnimation(clip.animation, clipDurSec)
  const out: Pick<ExportPictureConfig, 'animIn' | 'animInDuration' | 'animOut' | 'animOutDuration'> = {}
  if (anim.in !== 'none' && anim.inDuration > 0) {
    out.animIn = anim.in
    out.animInDuration = round(anim.inDuration, 2)
  }
  if (anim.out !== 'none' && anim.outDuration > 0) {
    out.animOut = anim.out
    out.animOutDuration = round(anim.outDuration, 2)
  }
  return out
}

export function buildSegmentRanges(content: TimelineContent): RecreateExportSegmentRange[] {
  const transitions = resolveTransitions(content.videoSegments, content.transitionClips)
  const byRight = new Map(transitions.map(t => [t.rightSegId, t]))
  return content.videoSegments.map((seg, i) => {
    const r: RecreateExportSegmentRange = {
      episodeNum: seg.sourceType && seg.sourceType !== 'episode' ? 0 : seg.episodeNum,
      startTime: round(seg.startTime, 2),
      endTime: round(seg.endTime, 2),
      volume: volumePercentToGain(seg.muted ? 0 : seg.volume),
      videoUrl: seg.videoUrl
    }
    const fade = clampFade(seg.fadeInSec, seg.fadeOutSec, seg.duration)
    if (fade.fadeIn > 0) r.fadeInDuration = round(fade.fadeIn, 1)
    if (fade.fadeOut > 0) r.fadeOutDuration = round(fade.fadeOut, 1)
    // 转场挂在切点左侧片段上：本段与下一段之间
    const next = content.videoSegments[i + 1]
    const t = next ? byRight.get(next.id) : undefined
    if (t) {
      r.transitionType = t.type
      r.transitionDuration = round(t.duration, 2)
    }
    if (seg.sourceType === 'placed' || seg.sourceType === 'project') r.sourceType = seg.sourceType
    if (seg.sourceType === 'placed' && Number.isInteger(seg.materialId)) r.materialId = seg.materialId
    return r
  })
}

export function buildBgmList(bgm: BgmClip[], vocals: BgmClip[], total: number): ExportBgmConfig[] {
  const one = (clip: BgmClip, track: 'bgm' | 'vocals'): ExportBgmConfig | null => {
    const visible = getAudioClipVisibleWidth(clip)
    const duration = round(pctToSec(visible, total), 2)
    if (duration <= 0 || !clip.audioUrl) return null
    const item: ExportBgmConfig = {
      audioUrl: clip.audioUrl,
      volume: volumePercentToGain(clip.volume),
      startTime: round(pctToSec(clip.startPercent, total), 2),
      duration,
      loop: false,
      track
    }
    if ((clip.sourceOffset ?? 0) > 0) item.audioStartTime = round(clip.sourceOffset!, 3)
    if (track === 'bgm') {
      const fade = clampFade(clip.fadeInSec, clip.fadeOutSec, duration)
      if (fade.fadeIn > 0) item.fadeInDuration = round(fade.fadeIn, 2)
      if (fade.fadeOut > 0) item.fadeOutDuration = round(fade.fadeOut, 2)
    }
    return item
  }
  return [...bgm.map(c => one(c, 'bgm')), ...vocals.map(c => one(c, 'vocals'))].filter((x): x is ExportBgmConfig => !!x)
}

export function buildMosaics(content: TimelineContent, total: number): ExportMosaicConfig[] {
  return content.mosaicClips.map(m => {
    const startTime = round(pctToSec(m.startPercent, total), 2)
    const endTime = round(Math.min(total, pctToSec(m.startPercent + m.widthPercent, total)), 2)
    const out: ExportMosaicConfig = { coordinateOrigin: 'TopLeft', x: round(m.x, 2), y: round(m.y, 2), width: round(m.width, 2), height: round(m.height, 2), startTime, endTime }
    if (m.blurStrength !== undefined) out.blurStrength = m.blurStrength
    return out
  }).filter(m => m.endTime > m.startTime)
}

/** 图片轨 + 烘焙文字 → pictures（文字 zIndex = 100 + row，图片 0~99） */
export function buildPictures(content: TimelineContent, total: number, baked: BakedText[], output: { width: number; height: number }): ExportPictureConfig[] {
  const pics: ExportPictureConfig[] = []
  content.imageClips.forEach((img, i) => {
    const startTime = round(pctToSec(img.startPercent, total), 2)
    const endTime = round(Math.min(total, pctToSec(img.startPercent + img.widthPercent, total)), 2)
    if (endTime <= startTime) return
    const p: ExportPictureConfig = { url: img.imageUrl, xPos: `${round(img.xPos, 2).toFixed(2)}%`, yPos: `${round(img.yPos, 2).toFixed(2)}%`, width: `${round(img.sizePercent, 2).toFixed(2)}%`, startTime, endTime, source: 'image', sourceClipId: img.id, zIndex: Math.min(99, i) }
    if ((img.opacity ?? 100) < 100) p.opacity = round((img.opacity ?? 100) / 100, 2)
    pics.push(p)
  })
  const bakedById = new Map(baked.map(b => [b.clipId, b]))
  const texts = [...content.textClips].filter(c => c.content.trim()).sort((a, b) => (a.row ?? 0) - (b.row ?? 0))
  for (const clip of texts) {
    const b = bakedById.get(clip.id)
    if (!b) continue
    const startSec = pctToSec(clip.startPercent, total)
    const endSec = Math.min(total, pctToSec(clip.startPercent + clip.widthPercent, total))
    if (endSec - startSec <= 0) continue
    const wPct = (b.width / output.width) * 100
    const hPct = (b.height / output.height) * 100
    const leftPct = clip.region.x - (b.offsetX / output.width) * 100
    const topPct = clip.region.y - (b.offsetY / output.height) * 100
    pics.push({
      url: b.url,
      xPos: `${(leftPct + wPct / 2).toFixed(2)}%`,
      yPos: `${(topPct + hPct / 2).toFixed(2)}%`,
      width: `${wPct.toFixed(2)}%`,
      height: `${hPct.toFixed(2)}%`,
      startTime: round(startSec, 2),
      endTime: round(endSec, 2),
      ...buildAnimFields(clip, endSec - startSec),
      source: 'text',
      sourceClipId: clip.id,
      zIndex: 100 + (clip.row ?? 0)
    })
  }
  return pics
}

export interface BuildExportInput {
  content: TimelineContent
  editorState: EditorState
  recreateProjectId: number
  clientRequestId: string
  returnedTaskId?: number
  dramaId?: string
  resolution: OutputResolution
  baked: BakedText[]
}

export function buildExportRequest(input: BuildExportInput): RecreateExportSubmitReq {
  const { content } = input
  const total = content.videoSegments.reduce((a, s) => a + s.duration, 0)
  const res = OUTPUT_RESOLUTIONS.find(r => r.value === input.resolution) ?? OUTPUT_RESOLUTIONS[0]
  const output = { width: res.width, height: res.height }
  const pictures = buildPictures(content, total, input.baked, output)
  const bgmList = buildBgmList(content.bgmClips, content.vocalsClips, total)
  const mosaics = buildMosaics(content, total)
  const bakedById = new Map(input.baked.map(b => [b.clipId, b.url]))
  const req: RecreateExportSubmitReq = {
    recreateProjectId: input.recreateProjectId,
    clientRequestId: input.clientRequestId,
    resolution: output,
    segmentRanges: buildSegmentRanges(content),
    editorState: input.editorState,
    // 兼容字段（后端不解析）：文字与 PNG 按 clipId 对应（修原版按下标对齐对不上的问题）
    fontStyleJson: JSON.stringify({ version: 1, generatedAt: Date.now(), textClips: content.textClips.map(c => ({ ...c, apngUrl: bakedById.get(c.id) })) }),
    composeEngine: 'ffmpeg'
  }
  if (input.returnedTaskId) req.returnedTaskId = input.returnedTaskId
  if (input.dramaId) req.dramaId = input.dramaId
  if (pictures.length) req.pictures = pictures
  if (bgmList.length) req.bgmList = bgmList
  if (mosaics.length) req.mosaics = mosaics
  return req
}

// ------------------------------------------------------------------ 提交前校验（§4.2 顺序）

export type ExportCheck = { ok: true } | { ok: false; message: string; duration?: number }

/** 第 2~6 步（不含探测时长）：项目、视频轨、片段时间、字幕识别中 */
export function validateBeforeBake(opts: { recreateProjectId: number; segments: VideoSegment[]; recognizingSegIds: number[] }): ExportCheck {
  if (!opts.recreateProjectId) return { ok: false, message: EXPORT_MESSAGES.projectRequired }
  if (!opts.segments.length) return { ok: false, message: '没有视频片段可导出' }
  const bad = opts.segments.map((s, i) => ({ s, i })).filter(({ s }) => !(s.endTime > s.startTime))
  if (bad.length) {
    const list = bad.slice(0, 3).map(({ s, i }) => `第 ${i + 1} 段（${s.label}）结束时间 ${s.endTime.toFixed(2)}s 不大于开始时间 ${s.startTime.toFixed(2)}s`).join('；')
    return { ok: false, message: `视频片段时间无效，无法导出：${list}`, duration: 8000 }
  }
  if (opts.recognizingSegIds.length) return { ok: false, message: '字幕识别中，请等识别完成后再提交导出' }
  return { ok: true }
}

/**
 * 第 9 步：片段起止超出视频时长（结束容差 0.5s；探不到时用片段记录的 maxDuration 兜底，容差 1s）。
 * @param probed url → 实测时长（秒），null = 探测失败
 */
export function validateSegmentRanges(segments: VideoSegment[], probed: Map<string, number | null>): ExportCheck {
  const bad: string[] = []
  segments.forEach((s, i) => {
    const real = probed.get(s.videoUrl)
    const limit = real ?? s.maxDuration
    const tol = real == null ? 1 : 0.5
    if (limit > 0 && (s.startTime < 0 || s.endTime > limit + tol)) bad.push(`第 ${i + 1} 段（${s.label}）${s.startTime.toFixed(2)}~${s.endTime.toFixed(2)}s，视频时长 ${limit.toFixed(2)}s`)
  })
  if (bad.length) return { ok: false, message: `视频片段时间超出视频时长，无法导出：${bad.slice(0, 3).join('；')}`, duration: 8000 }
  return { ok: true }
}
