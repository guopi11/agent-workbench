/**
 * 导出请求（RecreateExportSubmitReq）的结构校验与规范化。业务校验（项目归属、源时长）在 export-service.ts。
 * 显式 import，种子脚本可用。
 */
import { z } from 'zod'
import { TRANSITION_KEYS, type RecreateExportSubmitReq, type TextAnimationPreset } from '../../shared/lightedit'
import { parsePercent } from './util'

const ANIM_PRESETS: TextAnimationPreset[] = [
  'none', 'fadeIn', 'fadeOut', 'slideInLeft', 'slideInRight', 'slideInTop', 'slideInBottom', 'slideOutLeft', 'slideOutRight', 'slideOutTop', 'slideOutBottom',
  'zoomIn', 'zoomOut', 'circleIn', 'dissolveIn', 'wipeInRight', 'wipeInLeft', 'wipeInBottom', 'wipeInTop',
  'featherWipeInRight', 'featherWipeInLeft', 'featherWipeInTop', 'featherWipeInBottom', 'circleOut', 'dissolveOut',
  'wipeOutRight', 'wipeOutLeft', 'wipeOutBottom', 'wipeOutTop', 'featherWipeOutRight', 'featherWipeOutLeft', 'featherWipeOutTop', 'featherWipeOutBottom',
  'gradualIn', 'gradualOut', 'popOut', 'popIn'
]
export const ANIM_PRESET_SET = new Set<string>(ANIM_PRESETS)

const num = z.number().finite()
const sec = num.min(0).max(24 * 3600)
const url = z.string().trim().min(1).max(2048)
/** '50.00%'、'50'、50 都接受，统一成数字 */
const pct = z.union([z.string().max(32), num]).transform((v, ctx) => {
  const n = parsePercent(v)
  if (!Number.isFinite(n)) { ctx.addIssue({ code: 'custom', message: '百分比格式不正确' }); return z.NEVER }
  return n
})
const anim = z.string().max(40).optional().transform(v => (v && ANIM_PRESET_SET.has(v) ? (v as TextAnimationPreset) : undefined))

export const segmentSchema = z.object({
  episodeNum: z.number().int().min(0).max(100000).optional().default(0),
  startTime: num,
  endTime: num,
  volume: num.min(0).max(10).optional(),
  fadeInDuration: num.min(0).max(10).optional(),
  fadeOutDuration: num.min(0).max(10).optional(),
  transitionType: z.string().max(40).optional(),
  transitionDuration: num.min(0).max(3).optional(),
  sourceType: z.string().max(20).optional(),
  videoUrl: z.string().max(2048).optional().default(''),
  materialId: z.union([z.number().int(), z.string().regex(/^\d+$/).transform(Number)]).optional()
}).passthrough()

export const pictureSchema = z.object({
  url,
  xPos: pct,
  yPos: pct,
  width: pct,
  height: pct.optional(),
  startTime: sec,
  endTime: sec,
  opacity: num.min(0).max(1).optional(),
  animIn: anim,
  animInDuration: num.min(0).max(60).optional(),
  animOut: anim,
  animOutDuration: num.min(0).max(60).optional(),
  source: z.enum(['image', 'text']).optional(),
  sourceClipId: z.string().max(200).optional(),
  zIndex: z.number().int().min(-1000).max(100000).optional()
}).passthrough()

export const bgmSchema = z.object({
  audioUrl: url,
  volume: num.min(0).max(10).optional(),
  startTime: sec.optional().default(0),
  duration: sec,
  loop: z.boolean().optional(),
  audioStartTime: sec.optional(),
  fadeInDuration: num.min(0).max(60).optional(),
  fadeOutDuration: num.min(0).max(60).optional(),
  track: z.enum(['bgm', 'vocals']).optional()
}).passthrough()

export const mosaicSchema = z.object({
  coordinateOrigin: z.string().max(20).optional(),
  x: pct, y: pct, width: pct, height: pct,
  startTime: sec,
  endTime: sec,
  blurStrength: num.min(0).max(20).optional()
}).passthrough()

export const exportSubmitSchema = z.object({
  recreateProjectId: z.number().int().positive({ message: '缺少二创项目信息，无法提交导出' }),
  clientRequestId: z.string().trim().min(1, '缺少 clientRequestId').max(64),
  returnedTaskId: z.number().int().positive().optional(),
  dramaId: z.string().max(64).optional(),
  resolution: z.object({ width: z.number().int().min(64).max(4096), height: z.number().int().min(64).max(4096) }),
  segmentRanges: z.array(segmentSchema).max(100),
  pictures: z.array(pictureSchema).max(200).optional().default([]),
  titles: z.array(z.object({}).passthrough()).max(200).optional(),
  bgmList: z.array(bgmSchema).max(50).optional().default([]),
  mosaics: z.array(mosaicSchema).max(50).optional().default([]),
  editorState: z.object({ version: z.number().int() }).passthrough(),
  fontStyleJson: z.string().max(2_000_000).optional(),
  composeEngine: z.string().max(20).optional(),
  bitrate: z.number().int().min(100).max(100_000).optional(),
  fps: z.number().int().min(10).max(60).optional()
}).passthrough()

export type ExportSubmitInput = z.infer<typeof exportSubmitSchema>

export const TRANSITION_KEY_SET = new Set<string>(TRANSITION_KEYS)

/** 存库 / 渲染用的规范化请求（editorState 单独存列，这里不含） */
export type StoredExportRequest = Omit<RecreateExportSubmitReq, 'editorState'> & { editorState?: never }

/** 第一个 zod 问题 → 中文提示 */
export function zodMessage(e: z.ZodError): string {
  const i = e.issues[0]
  if (!i) return '参数不合法'
  const path = i.path.join('.')
  if (/[\u4e00-\u9fa5]/.test(i.message)) return i.message
  return `参数不合法：${path || '请求体'}（${i.message}）`
}
