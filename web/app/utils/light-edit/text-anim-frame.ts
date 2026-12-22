/**
 * 文字入场 / 出场动画在某一时刻的画面状态（预览用，纯函数）。
 *
 * 原版用 CSS keyframes + 负的 animation-delay 定位到播放头对应的帧（V/index.vue:20740-21210、6246-6327）；
 * 这里把同一套关键帧换成按时间直接求值，暂停、拖播放头、逐帧都能看，也方便单测。
 * 关键帧与原版一致：滑入 / 滑出平移 100% 自身尺寸，放大 / 缩小 0↔1，擦开 / 擦除用 inset，圆形 circle(0%~75%)，
 * 羽化在擦除基础上加方向渐变遮罩；渐入 / 渐出线性，淡入 / 淡出 ease。
 */
import type { TextAnimation, TextAnimationPreset } from '../../../shared/lightedit'

export interface TextAnimFrame {
  opacity: number
  transform?: string
  clipPath?: string
  maskImage?: string
}

const easeOut = (p: number) => 1 - (1 - p) * (1 - p)
const easeIn = (p: number) => p * p
const lerp = (a: number, b: number, p: number) => a + (b - a) * p

function insetFor(dir: 'Right' | 'Left' | 'Top' | 'Bottom', hidden: number, entering: boolean) {
  // 入场 wipeInRight：从左往右揭开 → 右侧 inset 由 100% 到 0；出场 wipeOutRight：从左往右收起 → 左侧 inset 0 到 100%
  const h = `${(hidden * 100).toFixed(2)}%`
  const map = entering
    ? { Right: `inset(0 ${h} 0 0)`, Left: `inset(0 0 0 ${h})`, Top: `inset(${h} 0 0 0)`, Bottom: `inset(0 0 ${h} 0)` }
    : { Right: `inset(0 0 0 ${h})`, Left: `inset(0 ${h} 0 0)`, Top: `inset(0 0 ${h} 0)`, Bottom: `inset(${h} 0 0 0)` }
  return map[dir]
}

const featherMask = { Right: 'linear-gradient(to right, #000 70%, transparent 100%)', Left: 'linear-gradient(to left, #000 70%, transparent 100%)', Top: 'linear-gradient(to top, #000 70%, transparent 100%)', Bottom: 'linear-gradient(to bottom, #000 70%, transparent 100%)' }

function popIn(p: number): { scale: number; opacity: number } {
  if (p < 0.6) return { scale: lerp(0.3, 1.12, p / 0.6), opacity: p / 0.6 }
  if (p < 0.8) return { scale: lerp(1.12, 0.96, (p - 0.6) / 0.2), opacity: 1 }
  return { scale: lerp(0.96, 1, (p - 0.8) / 0.2), opacity: 1 }
}
function popOut(p: number): { scale: number; opacity: number } {
  if (p < 0.3) return { scale: lerp(1, 1.12, p / 0.3), opacity: 1 }
  return { scale: lerp(1.12, 0.2, (p - 0.3) / 0.7), opacity: 1 - (p - 0.3) / 0.7 }
}

/**
 * @param p 入场进度 0→1（0 = 完全未出现），出场进度 0→1（1 = 完全消失）
 */
export function presetFrame(preset: TextAnimationPreset, p: number): TextAnimFrame {
  const k = Math.max(0, Math.min(1, p))
  switch (preset) {
    case 'fadeIn': return { opacity: easeOut(k) }
    case 'gradualIn': case 'dissolveIn': return { opacity: k }
    case 'fadeOut': return { opacity: 1 - easeIn(k) }
    case 'gradualOut': case 'dissolveOut': return { opacity: 1 - k }
    case 'popIn': { const f = popIn(k); return { opacity: f.opacity, transform: `scale(${f.scale.toFixed(4)})` } }
    case 'popOut': { const f = popOut(k); return { opacity: f.opacity, transform: `scale(${f.scale.toFixed(4)})` } }
    case 'zoomIn': { const e = easeOut(k); return { opacity: e, transform: `scale(${e.toFixed(4)})` } }
    case 'zoomOut': { const e = easeIn(k); return { opacity: 1 - e, transform: `scale(${(1 - e).toFixed(4)})` } }
    case 'slideInLeft': { const e = easeOut(k); return { opacity: e, transform: `translateX(${((e - 1) * 100).toFixed(2)}%)` } }
    case 'slideInRight': { const e = easeOut(k); return { opacity: e, transform: `translateX(${((1 - e) * 100).toFixed(2)}%)` } }
    case 'slideInTop': { const e = easeOut(k); return { opacity: e, transform: `translateY(${((e - 1) * 100).toFixed(2)}%)` } }
    case 'slideInBottom': { const e = easeOut(k); return { opacity: e, transform: `translateY(${((1 - e) * 100).toFixed(2)}%)` } }
    case 'slideOutLeft': { const e = easeIn(k); return { opacity: 1 - e, transform: `translateX(${(-e * 100).toFixed(2)}%)` } }
    case 'slideOutRight': { const e = easeIn(k); return { opacity: 1 - e, transform: `translateX(${(e * 100).toFixed(2)}%)` } }
    case 'slideOutTop': { const e = easeIn(k); return { opacity: 1 - e, transform: `translateY(${(-e * 100).toFixed(2)}%)` } }
    case 'slideOutBottom': { const e = easeIn(k); return { opacity: 1 - e, transform: `translateY(${(e * 100).toFixed(2)}%)` } }
    case 'circleIn': return { opacity: 1, clipPath: `circle(${(easeOut(k) * 75).toFixed(2)}% at 50% 50%)` }
    case 'circleOut': return { opacity: 1, clipPath: `circle(${((1 - easeIn(k)) * 75).toFixed(2)}% at 50% 50%)` }
    case 'wipeInRight': case 'wipeInLeft': case 'wipeInTop': case 'wipeInBottom': {
      const dir = preset.slice(6) as 'Right' | 'Left' | 'Top' | 'Bottom'
      return { opacity: 1, clipPath: insetFor(dir, 1 - easeOut(k), true) }
    }
    case 'wipeOutRight': case 'wipeOutLeft': case 'wipeOutTop': case 'wipeOutBottom': {
      const dir = preset.slice(7) as 'Right' | 'Left' | 'Top' | 'Bottom'
      return { opacity: 1, clipPath: insetFor(dir, easeIn(k), false) }
    }
    case 'featherWipeInRight': case 'featherWipeInLeft': case 'featherWipeInTop': case 'featherWipeInBottom': {
      const dir = preset.slice(13) as 'Right' | 'Left' | 'Top' | 'Bottom'
      return { opacity: 1, clipPath: insetFor(dir, 1 - easeOut(k), true), maskImage: featherMask[dir] }
    }
    case 'featherWipeOutRight': case 'featherWipeOutLeft': case 'featherWipeOutTop': case 'featherWipeOutBottom': {
      const dir = preset.slice(14) as 'Right' | 'Left' | 'Top' | 'Bottom'
      return { opacity: 1, clipPath: insetFor(dir, easeIn(k), false), maskImage: featherMask[dir] }
    }
    default: return { opacity: 1 }
  }
}

/**
 * 片段内第 local 秒的动画状态。入场从片段起点算，出场从片段终点倒推；两者都不在时返回 opacity 1。
 * 时长为 0 或「无」的一侧不生效（与导出一致：时长 0 不下发）。
 */
export function textAnimFrameAt(anim: TextAnimation | undefined, local: number, clipDur: number): TextAnimFrame {
  if (!anim) return { opacity: 1 }
  if (anim.in !== 'none' && anim.inDuration > 0 && local < anim.inDuration) return presetFrame(anim.in, local / anim.inDuration)
  if (anim.out !== 'none' && anim.outDuration > 0 && local > clipDur - anim.outDuration) {
    return presetFrame(anim.out, (local - (clipDur - anim.outDuration)) / anim.outDuration)
  }
  return { opacity: 1 }
}

/** 是否入场动画（用于判断 p 的含义） */
export function isInPreset(p: TextAnimationPreset) {
  return p.includes('In') || p === 'popIn'
}
