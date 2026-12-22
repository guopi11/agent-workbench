/**
 * 转场：11 种火山语义 key → FFmpeg xfade。
 *
 * 选择顺序：custom 表达式（当前构建支持 xfade=custom 时）→ 契约 TRANSITIONS[].xfade 的候选（取 listXfadeTransitions() 里第一个支持的）→ fade。
 * 降级到 fade 时写 warning。时间轴按「非交叠、以切点为中心」：见 pipeline.ts。
 */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { TRANSITIONS, type TransitionType } from '../../../shared/lightedit'
import { ffmpegPath, listXfadeTransitions } from '../../utils/ffmpeg'

const execFileAsync = promisify(execFile)

export interface ResolvedTransition {
  key: TransitionType
  /** xfade 的 transition 值（custom 时带 expr） */
  xfade: string
  expr?: string
  /** 自定义表达式按 yuv444p 逐像素计算 */
  needs444?: boolean
  warning?: string
}

/**
 * 自定义表达式（xfade custom：A/B 为两段同位置像素值，P 从 1 走到 0，X/Y/W/H 为平面坐标与尺寸，PLANE 为平面序号）。
 * 不用 st()/ld()：xfade 是切片多线程，表达式变量会被多个线程同时写。
 */
export const CUSTOM_TRANSITIONS: Partial<Record<TransitionType, { expr: string; note: string }>> = {
  // 六角形：从画面中心展开一个尖顶六边形（六边形距离场），边缘 2% 软化
  hexagon: {
    expr: 'A+(B-A)*clip(((1-P)*max(H/2,0.433*W+0.25*H)*1.06-max(abs(Y-H/2),abs(X-W/2)*0.866+abs(Y-H/2)*0.5))/(0.02*H)+0.5,0,1)',
    note: '六边形距离场展开'
  },
  // 晚霞：交叉淡化，过程中段叠一层暖橙色（YUV 下 Y=200、U=95、V=175），两端为原画
  sunsetTransition: {
    expr: '(A*P+B*(1-P))*(1-0.45*(1-abs(2*P-1)))+if(eq(PLANE,0),200,if(eq(PLANE,1),95,175))*0.45*(1-abs(2*P-1))',
    note: '交叉淡化 + 中段暖色叠加'
  }
}

let customSupport: Promise<boolean> | null = null
/** 当前构建的 xfade 是否有 expr 选项（custom 转场） */
export function xfadeSupportsCustom(): Promise<boolean> {
  customSupport ??= execFileAsync(ffmpegPath(), ['-hide_banner', '-h', 'filter=xfade'], { windowsHide: true, maxBuffer: 4 << 20 })
    .then(({ stdout }) => /^\s+expr\s+<string>/m.test(stdout) && /^\s+custom\s+-1/m.test(stdout))
    .catch(() => false)
  return customSupport
}

/** 解析一个切点的转场；key 不认识时返回 null（硬切） */
export async function resolveTransition(key: string, opts: { allowCustom?: boolean } = {}): Promise<ResolvedTransition | null> {
  const meta = TRANSITIONS.find(t => t.key === key)
  if (!meta) return null
  const custom = CUSTOM_TRANSITIONS[meta.key]
  if (custom && opts.allowCustom !== false && await xfadeSupportsCustom()) {
    return { key: meta.key, xfade: 'custom', expr: custom.expr, needs444: true }
  }
  const supported = new Set(await listXfadeTransitions().catch(() => [] as string[]))
  const hit = meta.xfade.find(n => supported.has(n))
  if (hit) return { key: meta.key, xfade: hit }
  return { key: meta.key, xfade: 'fade', warning: `转场「${meta.name}」在当前 FFmpeg 构建里没有可用的 xfade 实现（候选 ${meta.xfade.join('/')}），已降级为 fade` }
}

/** 报告用：每种转场实际映射 */
export async function transitionTable(): Promise<Array<{ key: string; name: string; xfade: string; candidates: string[] }>> {
  const out = []
  for (const t of TRANSITIONS) {
    const r = await resolveTransition(t.key)
    out.push({ key: t.key, name: t.name, xfade: r?.xfade ?? '-', candidates: t.xfade })
  }
  return out
}
