/**
 * 图片 / 烘焙文字 PNG 的入场、出场动画 → FFmpeg 滤镜与 overlay 坐标表达式。
 *
 * 语义对齐原版前端预览（light-edit-volc/index.vue 的 CSS keyframes）：
 *   fadeIn/gradualIn、fadeOut/gradualOut：透明度线性 0↔1
 *   slideIn*：从「自身宽 / 高的 100%」偏移处滑到原位，同时 0→1 淡入；slideOut* 反向
 *   zoomIn / zoomOut：围绕中心 0↔1 缩放 + 淡入淡出
 *   popIn：0.3 →(60%) 1.12 →(80%) 0.96 →(100%) 1，透明度在前 60% 到 1；popOut：1 →(30%) 1.12 →(100%) 0.2，后 70% 淡出
 *   wipe* / featherWipe* / circle*：geq 逐像素 alpha 蒙版（近似）；dissolve*：透明度渐变（近似，与原版预览一致）
 * 入场 + 出场 ≥ 展示时长时两者按 0.9 × 展示时长 等比压缩（与原版 Vendor 一致）。
 */
import type { TextAnimationPreset } from '../../../shared/lightedit'

export interface AnimInput {
  /** 成片时间轴（秒） */
  start: number
  end: number
  animIn?: TextAnimationPreset
  animInDuration?: number
  animOut?: TextAnimationPreset
  animOutDuration?: number
}

export interface AnimResolved {
  inType: TextAnimationPreset | 'none'
  outType: TextAnimationPreset | 'none'
  din: number
  dout: number
  compressed: boolean
}

const DEFAULT_ANIM_SEC = 1.0
const n = (v: number) => (Math.round(v * 10000) / 10000).toString()

const IN_ALIAS: Record<string, TextAnimationPreset> = { gradualIn: 'fadeIn' }
const OUT_ALIAS: Record<string, TextAnimationPreset> = { gradualOut: 'fadeOut' }
const IN_TYPES = new Set(['fadeIn', 'slideInLeft', 'slideInRight', 'slideInTop', 'slideInBottom', 'zoomIn', 'popIn', 'circleIn', 'dissolveIn',
  'wipeInRight', 'wipeInLeft', 'wipeInBottom', 'wipeInTop', 'featherWipeInRight', 'featherWipeInLeft', 'featherWipeInTop', 'featherWipeInBottom'])
const OUT_TYPES = new Set(['fadeOut', 'slideOutLeft', 'slideOutRight', 'slideOutTop', 'slideOutBottom', 'zoomOut', 'popOut', 'circleOut', 'dissolveOut',
  'wipeOutRight', 'wipeOutLeft', 'wipeOutBottom', 'wipeOutTop', 'featherWipeOutRight', 'featherWipeOutLeft', 'featherWipeOutTop', 'featherWipeOutBottom'])
/** 只能近似的预设（会写 warning） */
export const APPROX_PRESETS = new Set(['circleIn', 'circleOut', 'dissolveIn', 'dissolveOut',
  'wipeInRight', 'wipeInLeft', 'wipeInBottom', 'wipeInTop', 'wipeOutRight', 'wipeOutLeft', 'wipeOutBottom', 'wipeOutTop',
  'featherWipeInRight', 'featherWipeInLeft', 'featherWipeInTop', 'featherWipeInBottom', 'featherWipeOutRight', 'featherWipeOutLeft', 'featherWipeOutTop', 'featherWipeOutBottom'])

/** 归一化预设与时长，执行 0.9 倍压缩 */
export function resolveAnim(a: AnimInput): AnimResolved {
  const rawIn = a.animIn ? IN_ALIAS[a.animIn] ?? a.animIn : 'none'
  const rawOut = a.animOut ? OUT_ALIAS[a.animOut] ?? a.animOut : 'none'
  // 入场位置给了出场预设（或反之）时，按「无」处理
  const inType = IN_TYPES.has(rawIn) ? rawIn : 'none'
  const outType = OUT_TYPES.has(rawOut) ? rawOut : 'none'
  let din = inType === 'none' ? 0 : Math.max(0.05, a.animInDuration ?? DEFAULT_ANIM_SEC)
  let dout = outType === 'none' ? 0 : Math.max(0.05, a.animOutDuration ?? DEFAULT_ANIM_SEC)
  const D = Math.max(0, a.end - a.start)
  let compressed = false
  if (din + dout > 0 && din + dout >= D) {
    const f = (0.9 * D) / (din + dout)
    din *= f
    dout *= f
    compressed = true
  }
  return { inType, outType, din, dout, compressed }
}

export interface AnimFilters {
  /** 逐帧滤镜（接在 loop/setpts/trim 之后，输入 rgba，尺寸 w×h） */
  frameFilters: string[]
  /** overlay 的 x / y 表达式 */
  x: string
  y: string
  warnings: string[]
}

/**
 * 生成动画滤镜。w/h 为图片在画布上的像素尺寸，x0/y0 为左上角；时间为成片轴秒。
 * 表达式里的 t（scale/overlay）、T（geq）都是帧时间戳，图片流已经 setpts 到成片时间轴。
 */
export function buildAnimFilters(o: { w: number; h: number; x0: number; y0: number; start: number; end: number; anim: AnimResolved; label: string }): AnimFilters {
  const { w, h, x0, y0, start: S, end: E, anim } = o
  const { inType, outType, din, dout } = anim
  const warnings: string[] = []
  const frame: string[] = []
  // 进度：p 入场 0→1，q 出场 0→1（overlay / scale 用 t，geq 用 T）
  const p = (tv: string) => (din > 0 ? `clip((${tv}-${n(S)})/${n(din)},0,1)` : '1')
  const q = (tv: string) => (dout > 0 ? `clip((${tv}-${n(E - dout)})/${n(dout)},0,1)` : '0')
  const easeOut = (e: string) => `((${e})*(2-(${e})))`
  const easeIn = (e: string) => `((${e})*(${e}))`

  // ---- 位移（overlay 表达式）
  let dx = '0'
  let dy = '0'
  const addX = (e: string) => { dx = dx === '0' ? e : `${dx}+${e}` }
  const addY = (e: string) => { dy = dy === '0' ? e : `${dy}+${e}` }
  if (inType === 'slideInLeft') addX(`-${w}*(1-${easeOut(p('t'))})`)
  if (inType === 'slideInRight') addX(`${w}*(1-${easeOut(p('t'))})`)
  if (inType === 'slideInTop') addY(`-${h}*(1-${easeOut(p('t'))})`)
  if (inType === 'slideInBottom') addY(`${h}*(1-${easeOut(p('t'))})`)
  if (outType === 'slideOutLeft') addX(`-${w}*${easeIn(q('t'))}`)
  if (outType === 'slideOutRight') addX(`${w}*${easeIn(q('t'))}`)
  if (outType === 'slideOutTop') addY(`-${h}*${easeIn(q('t'))}`)
  if (outType === 'slideOutBottom') addY(`${h}*${easeIn(q('t'))}`)

  // ---- 缩放（scale eval=frame + pad 回固定尺寸，保持中心不动）
  const scaleTerms: string[] = []
  if (inType === 'zoomIn') scaleTerms.push(`max(0.02,${easeOut(p('t'))})`)
  if (outType === 'zoomOut') scaleTerms.push(`max(0.02,1-${easeIn(q('t'))})`)
  if (inType === 'popIn') {
    const pp = p('t')
    scaleTerms.push(`if(lt(${pp},0.6),0.3+0.82*${pp}/0.6,if(lt(${pp},0.8),1.12-0.16*(${pp}-0.6)/0.2,0.96+0.04*(${pp}-0.8)/0.2))`)
  }
  if (outType === 'popOut') {
    const qq = q('t')
    scaleTerms.push(`if(lt(${qq},0.3),1+0.12*${qq}/0.3,max(0.02,1.12-0.92*(${qq}-0.3)/0.7))`)
  }
  if (scaleTerms.length) {
    const f = scaleTerms.join('*')
    // 放大超过原尺寸时（popIn/popOut 的 1.12）外框也要放大，所以 pad 到 1.12 倍再居中
    const big = inType === 'popIn' || outType === 'popOut'
    const PW = big ? even(w * 1.12) : even(w)
    const PH = big ? even(h * 1.12) : even(h)
    // 缩放后用 pad 补回固定尺寸（透明），下游 overlay 看到的帧尺寸不变
    frame.push(`scale=w='max(2,trunc(${w}*(${f})/2)*2)':h='max(2,trunc(${h}*(${f})/2)*2)':eval=frame:flags=bilinear`)
    frame.push(`pad=w=${PW}:h=${PH}:x='(ow-iw)/2':y='(oh-ih)/2':color=black@0:eval=frame`)
    if (PW !== w || PH !== h) {
      // 外框放大后左上角要往回挪，保证中心不变
      const ox = Math.round((PW - w) / 2)
      const oy = Math.round((PH - h) / 2)
      addX(`-${ox}`)
      addY(`-${oy}`)
    }
  }

  // ---- alpha 蒙版（geq，近似）
  const F = 0.3 // 羽化宽度占比（原版预览 mask 70%→100%）
  const geqIn = maskExpr(inType, p('T'), 'in', F)
  const geqOut = maskExpr(outType, q('T'), 'out', F)
  if (geqIn) frame.push(`geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='${geqIn}':enable='between(t,${n(S)},${n(S + din)})'`)
  if (geqOut) frame.push(`geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='${geqOut}':enable='between(t,${n(E - dout)},${n(E + 1)})'`)

  // ---- 透明度
  const fadeInTypes = new Set(['fadeIn', 'slideInLeft', 'slideInRight', 'slideInTop', 'slideInBottom', 'zoomIn', 'dissolveIn'])
  const fadeOutTypes = new Set(['fadeOut', 'slideOutLeft', 'slideOutRight', 'slideOutTop', 'slideOutBottom', 'zoomOut', 'dissolveOut'])
  if (fadeInTypes.has(inType)) frame.push(`fade=t=in:st=${n(S)}:d=${n(din)}:alpha=1`)
  if (inType === 'popIn') frame.push(`fade=t=in:st=${n(S)}:d=${n(din * 0.6)}:alpha=1`)
  if (fadeOutTypes.has(outType)) frame.push(`fade=t=out:st=${n(E - dout)}:d=${n(dout)}:alpha=1`)
  if (outType === 'popOut') frame.push(`fade=t=out:st=${n(E - dout * 0.7)}:d=${n(dout * 0.7)}:alpha=1`)

  for (const t of [inType, outType]) {
    if (APPROX_PRESETS.has(t)) warnings.push(`${o.label} 的动画「${t}」为近似实现（${t.startsWith('dissolve') ? '透明度渐变' : 'alpha 蒙版'}）`)
  }
  if (anim.compressed) warnings.push(`${o.label} 的入场 + 出场动画超过展示时长，已按 0.9 倍等比压缩`)

  return { frameFilters: frame, x: dx === '0' ? String(x0) : `${x0}+${dx}`, y: dy === '0' ? String(y0) : `${y0}+${dy}`, warnings }
}

function even(v: number) {
  return Math.max(2, Math.round(v / 2) * 2)
}

/** geq 的 alpha 表达式；不需要蒙版时返回 null。P 为进度表达式（入场 0→1 / 出场 0→1） */
function maskExpr(type: string, P: string, side: 'in' | 'out', F: number): string | null {
  const A = 'alpha(X,Y)'
  // 入场：可见比例 v = P；出场：可见比例 v = 1 - P
  const v = side === 'in' ? `(${P})` : `(1-${P})`
  const hard = (cond: string) => `${A}*${cond}`
  const soft = (cov: string) => `${A}*clip(${cov},0,1)`
  switch (type) {
    // 入场擦开
    case 'wipeInRight': return hard(`lte(X,W*${v})`)
    case 'wipeInLeft': return hard(`gte(X,W*(1-${v}))`)
    case 'wipeInBottom': return hard(`lte(Y,H*${v})`)
    case 'wipeInTop': return hard(`gte(Y,H*(1-${v}))`)
    // 出场擦除（与原版预览一致：wipeOutRight 左边先消失）
    case 'wipeOutRight': return hard(`gte(X,W*(1-${v}))`)
    case 'wipeOutLeft': return hard(`lte(X,W*${v})`)
    case 'wipeOutTop': return hard(`lte(Y,H*${v})`)
    case 'wipeOutBottom': return hard(`gte(Y,H*(1-${v}))`)
    // 羽化：可见边界带 F 宽度的软边
    case 'featherWipeInRight': return soft(`(${v}*W*(1+${F})-X)/(W*${F})`)
    case 'featherWipeInLeft': return soft(`(X-((1-${v})*W*(1+${F})-W*${F}))/(W*${F})`)
    case 'featherWipeInBottom': return soft(`(${v}*H*(1+${F})-Y)/(H*${F})`)
    case 'featherWipeInTop': return soft(`(Y-((1-${v})*H*(1+${F})-H*${F}))/(H*${F})`)
    case 'featherWipeOutRight': return soft(`(X-((1-${v})*W*(1+${F})-W*${F}))/(W*${F})`)
    case 'featherWipeOutLeft': return soft(`(${v}*W*(1+${F})-X)/(W*${F})`)
    case 'featherWipeOutTop': return soft(`(${v}*H*(1+${F})-Y)/(H*${F})`)
    case 'featherWipeOutBottom': return soft(`(Y-((1-${v})*H*(1+${F})-H*${F}))/(H*${F})`)
    // 圆形：中心圆半径 = v × 75% × hypot(W,H)/√2（CSS circle(75%) 口径）
    case 'circleIn':
    case 'circleOut': return hard(`lte(hypot(X-W/2,Y-H/2),${v}*0.75*hypot(W,H)/1.41421)`)
    default: return null
  }
}
