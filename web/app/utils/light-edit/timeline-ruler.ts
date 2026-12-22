/**
 * 时间线刻度尺与缩放（原版 V/index.vue:2605-2958）。
 * - 缩放 2~200 px/s，默认 8；滑杆 0~1000 对数映射；「－ / ＋」×1.25
 * - 主刻度间距 ≥ 70px、短刻度 ≥ 6px；帧候选 [1,2,3,4,5,6,8,10,12,15]，秒候选 [1,2,5,10,15,30,60,...]
 * - 整秒标 mm:ss，秒内标 Nf；帧率固定 30（RULER_FPS）
 */
import { LIGHTEDIT_LIMITS } from '../../../shared/lightedit'

export const RULER_FPS = LIGHTEDIT_LIMITS.rulerFps
const { min: ZMIN, max: ZMAX } = LIGHTEDIT_LIMITS.timelineZoom
const FRAME_CANDIDATES = [1, 2, 3, 4, 5, 6, 8, 10, 12, 15]
const SECOND_CANDIDATES = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600]
const MAJOR_MIN_PX = 70
const MINOR_MIN_PX = 6

/** 候选间隔（秒），由小到大 */
const INTERVALS = [...FRAME_CANDIDATES.map(f => f / RULER_FPS), ...SECOND_CANDIDATES]

export function clampZoom(pxPerSec: number) {
  return Math.min(ZMAX, Math.max(ZMIN, pxPerSec))
}
/** 滑杆 0~1000 ↔ px/s（对数映射） */
export function zoomFromSlider(v: number) {
  const t = Math.max(0, Math.min(1000, v)) / 1000
  return clampZoom(ZMIN * (ZMAX / ZMIN) ** t)
}
export function sliderFromZoom(pps: number) {
  return Math.round((Math.log(clampZoom(pps) / ZMIN) / Math.log(ZMAX / ZMIN)) * 1000)
}

export function formatRulerLabel(sec: number) {
  const frames = Math.round(sec * RULER_FPS)
  const whole = Math.floor(frames / RULER_FPS)
  const f = frames % RULER_FPS
  if (f !== 0) return `${f}f`
  const m = Math.floor(whole / 60)
  const s = whole % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

export interface RulerTick { x: number; sec: number; major: boolean; label?: string }

export function pickRulerIntervals(pxPerSec: number) {
  const major = INTERVALS.find(i => i * pxPerSec >= MAJOR_MIN_PX) ?? SECOND_CANDIDATES[SECOND_CANDIDATES.length - 1]!
  // 短刻度：比主刻度小、能整除主刻度、间距 ≥ 6px 的最小间隔
  let minor: number | null = null
  for (const i of INTERVALS) {
    if (i >= major) break
    const ratio = major / i
    if (Math.abs(ratio - Math.round(ratio)) < 1e-6 && i * pxPerSec >= MINOR_MIN_PX) {
      minor = i
      break
    }
  }
  return { major, minor }
}

/** 只生成可见区 ±200px 的刻度 */
export function buildRulerTicks(pxPerSec: number, totalSec: number, viewStartPx: number, viewEndPx: number): RulerTick[] {
  const { major, minor } = pickRulerIntervals(pxPerSec)
  const step = minor ?? major
  const from = Math.max(0, (viewStartPx - 200) / pxPerSec)
  const to = Math.min(Math.max(totalSec, 0) + major, (viewEndPx + 200) / pxPerSec)
  const ticks: RulerTick[] = []
  const startIdx = Math.floor(from / step)
  for (let k = startIdx; k * step <= to + 1e-9; k += 1) {
    const sec = k * step
    const isMajor = Math.abs(sec / major - Math.round(sec / major)) < 1e-6
    ticks.push({ x: sec * pxPerSec, sec, major: isMajor, label: isMajor ? formatRulerLabel(sec) : undefined })
    if (ticks.length > 5000) break
  }
  return ticks
}

/** mm:ss.cc */
export function formatTimeCs(sec: number) {
  const s = Math.max(0, sec)
  const m = Math.floor(s / 60)
  const r = s - m * 60
  return `${String(m).padStart(2, '0')}:${r.toFixed(2).padStart(5, '0')}`
}
/** mm:ss */
export function formatTimeMs(sec: number) {
  const s = Math.max(0, Math.floor(sec))
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}
/** mm:ss:ff（分割线） */
export function formatTimeFrames(sec: number) {
  const frames = Math.round(Math.max(0, sec) * RULER_FPS)
  const whole = Math.floor(frames / RULER_FPS)
  return `${formatTimeMs(whole)}:${String(frames % RULER_FPS).padStart(2, '0')}`
}
