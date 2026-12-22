/**
 * 轻加工导出渲染流水线（lightedit-backend.md §8）：导出请求 → mp4。不访问数据库，种子脚本与 worker 共用。
 *
 * 阶段 A（segments）：逐段归一化，每段两个中间文件，按内容哈希缓存在 MEDIA_DIR/.render-cache（退回重做时复用）
 *   - 视频：[start − 左转场/2, end + 右转场/2]（源里没有帧时 tpad 克隆补帧）→ fps、适配画布（宽高比差 ≤5% 拉伸，否则 letterbox 黑边）→ H.264 中间文件
 *   - 音频：[start, end]（不随转场展宽，保证 Σ 音频 = Σ 片段时长）→ 48kHz 立体声 → 音量（线性，可 >1，后接 alimiter）→ 淡入淡出 → float WAV
 * 阶段 B（compose）：一次 filter_complex 合成
 *   视频：xfade 链（offset = 切点 − d/2，总长不变；无转场的切点 concat）→ 模糊（crop + gblur + overlay）→ 图片 / 文字 PNG（按 zIndex overlay，带动画）
 *   音频：片段原声 concat + BGM / 人声（atrim、afade、volume、adelay）→ amix normalize=0 → alimiter
 *   编码：libx264 + AAC，-movflags +faststart
 */
import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import { copyFile, mkdir, readdir, rename, rm, stat, utimes, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { ffmpegPath, ffTime, runFfmpeg, type ProbeResult } from '../../utils/ffmpeg'
import { extOf, mediaDir } from '../../utils/media'
import type { StoredExportRequest } from '../export-schema'
import { TRANSITION_KEY_SET } from '../export-schema'
import { downloadTo, probeSource, remoteInputArgs, resolveSource, type MediaSourceRef } from '../media-src'
import { clamp, parsePercent } from '../util'
import { buildAnimFilters, resolveAnim } from './anim'
import { resolveTransition, type ResolvedTransition } from './transitions'

const execFileAsync = promisify(execFile)

/** 渲染逻辑版本：改了滤镜图要加 1，让阶段 A 缓存与种子成片缓存失效 */
export const RENDER_VERSION = 1

export type RenderStageName = 'probe' | 'segments' | 'compose'

export interface RenderOptions {
  workDir: string
  outPath: string
  signal?: AbortSignal
  /** 整体进度 0~95（finalize 由调用方补到 100） */
  onProgress?: (p: { stage: RenderStageName; pct: number }) => void
  /** 阶段 A 缓存目录，默认 MEDIA_DIR/.render-cache；传 null 不缓存 */
  cacheDir?: string | null
  /** 截止时间（Date.now() 毫秒），每条 ffmpeg 命令的超时 = 剩余时间 */
  deadline?: number
}

export interface RenderResult {
  warnings: string[]
  totalSec: number
  width: number
  height: number
  fps: number
  bitrateKbps: number
  timings: { probeMs: number; segmentsMs: number; composeMs: number }
  cacheHits: number
}

/** 渲染失败（message 是可以直接展示的中文原因） */
export class RenderError extends Error {
  constructor(message: string, readonly retryable = true) {
    super(message)
    this.name = 'RenderError'
  }
}

const n = (v: number) => (Math.round(v * 10000) / 10000).toString()
const even = (v: number) => Math.max(2, Math.round(v / 2) * 2)

interface PlanSegment {
  index: number
  src: MediaSourceRef
  info: ProbeResult
  start: number
  end: number
  dur: number
  volume: number
  fadeIn: number
  fadeOut: number
}
interface PlanCut { d: number; t: ResolvedTransition | null }

let ffMajor: Promise<number> | null = null
/** FFmpeg 主版本号（决定滤镜脚本参数写法：≥7 用 -/filter_complex，否则 -filter_complex_script） */
export function ffmpegMajorVersion(): Promise<number> {
  ffMajor ??= execFileAsync(ffmpegPath(), ['-hide_banner', '-version'], { windowsHide: true })
    .then(({ stdout }) => Number(/ffmpeg version\s+\D*(\d+)\./.exec(stdout)?.[1] ?? 7))
    .catch(() => 7)
  return ffMajor
}

export function defaultBitrate(W: number, H: number): number {
  return Math.min(W, H) >= 1080 ? 4000 : 2500
}

/** 模糊强度 0~20 → 输出分辨率下的 gblur sigma：前端预览 CSS blur(强度 × 0.4px) @ 480px 画面高，按输出高等比放大 */
export function blurSigma(strength: number, outH: number): number {
  return Math.round(strength * 0.4 * (outH / 480) * 100) / 100
}

export async function renderExport(req: StoredExportRequest, opts: RenderOptions): Promise<RenderResult> {
  const warnings: string[] = []
  const W = even(req.resolution?.width || 720)
  const H = even(req.resolution?.height || 1280)
  const F = clamp(Math.round(req.fps ?? 30), 10, 60)
  const bitrate = req.bitrate && req.bitrate > 0 ? (req.bitrate >= 100_000 ? Math.round(req.bitrate / 1000) : req.bitrate) : defaultBitrate(W, H)
  const cacheDir = opts.cacheDir === null ? null : opts.cacheDir ?? path.join(mediaDir(), '.render-cache')
  if (cacheDir) await mkdir(cacheDir, { recursive: true })
  const timeLeft = () => (opts.deadline ? Math.max(5_000, opts.deadline - Date.now()) : 30 * 60_000)
  let lastPct = 0
  const report = (stage: RenderStageName, pct: number) => {
    lastPct = Math.max(lastPct, clamp(pct, 0, 95))
    try { opts.onProgress?.({ stage, pct: lastPct }) } catch { /* ignore */ }
  }
  const checkAbort = () => { if (opts.signal?.aborted) throw new RenderError('渲染已取消', false) }

  // ------------------------------------------------------------ probe
  const t0 = Date.now()
  report('probe', 1)
  if (!req.segmentRanges?.length) throw new RenderError('导出片段不能为空', false)
  const segs: PlanSegment[] = []
  for (const [i, s] of req.segmentRanges.entries()) {
    const src = resolveSource(s.videoUrl)
    if (!src) throw new RenderError(`第${i + 1}个片段视频地址无效或文件不存在：${s.videoUrl}`, false)
    let info: ProbeResult
    try { info = await probeSource(src) } catch (e) { throw new RenderError(`第${i + 1}个片段视频无法读取：${(e as Error).message.split('\n')[0]}`) }
    if (!info.hasVideo) throw new RenderError(`第${i + 1}个片段没有视频画面`, false)
    const srcDur = info.durationMs ? info.durationMs / 1000 : null
    const start = Math.max(0, s.startTime)
    let end = s.endTime
    if (srcDur !== null && end > srcDur) {
      if (end > srcDur + 0.5) throw new RenderError(`第${i + 1}个片段时间超出视频时长`, false)
      end = srcDur
    }
    if (!(end - start >= 0.05)) throw new RenderError(`第${i + 1}个片段起止时间不合法`, false)
    const dur = end - start
    let fadeIn = clamp(s.fadeInDuration ?? 0, 0, dur)
    let fadeOut = clamp(s.fadeOutDuration ?? 0, 0, dur)
    if (fadeIn + fadeOut > dur) { const f = dur / (fadeIn + fadeOut); fadeIn *= f; fadeOut *= f }
    segs.push({ index: i, src, info, start, end, dur, volume: clamp(s.volume ?? 1, 0, 10), fadeIn, fadeOut })
  }
  const total = segs.reduce((a, s) => a + s.dur, 0)

  // 切点转场
  const cuts: PlanCut[] = []
  for (let k = 0; k < segs.length - 1; k++) {
    const r = req.segmentRanges[k]!
    const type = r.transitionType
    if (!type) { cuts.push({ d: 0, t: null }); continue }
    if (!TRANSITION_KEY_SET.has(type)) { warnings.push(`第${k + 1}个切点的转场「${type}」不支持，已改为硬切`); cuts.push({ d: 0, t: null }); continue }
    const d = clamp(r.transitionDuration ?? 0.5, 0, Math.min(3, segs[k]!.dur, segs[k + 1]!.dur))
    if (d < 0.1) { cuts.push({ d: 0, t: null }); continue }
    const t = await resolveTransition(type)
    if (t?.warning) warnings.push(`第${k + 1}个切点：${t.warning}`)
    cuts.push({ d, t })
  }
  if (req.segmentRanges.at(-1)?.transitionType) { /* 最后一段上的转场按原版忽略 */ }

  // 图片 / 文字 PNG
  interface PlanPic { idx: number; path: string; w: number; h: number; x0: number; y0: number; S: number; E: number; opacity: number; z: number; order: number; label: string; anim: ReturnType<typeof resolveAnim> }
  const pics: PlanPic[] = []
  for (const [j, p] of (req.pictures ?? []).entries()) {
    const label = p.source === 'text' ? `第${j + 1}个文字贴片` : `第${j + 1}张图片`
    const src = resolveSource(p.url)
    if (!src) throw new RenderError(`${label}地址无效或文件不存在：${p.url}`, false)
    let localPath = src.path
    if (src.kind === 'remote') {
      localPath = path.join(opts.workDir, `pic_${j}.${extOf(p.url) || 'png'}`)
      try { await downloadTo(src.url, localPath, 50 * 1024 * 1024) } catch (e) { throw new RenderError(`${label}下载失败：${(e as Error).message}`) }
    }
    let iw = 0
    let ih = 0
    try { const pi = await probeSource({ kind: 'local', url: p.url, path: localPath }); iw = pi.width ?? 0; ih = pi.height ?? 0 } catch { /* 下面报错 */ }
    if (!iw || !ih) throw new RenderError(`${label}无法解析`, false)
    const S = clamp(p.startTime, 0, total)
    const E = clamp(p.endTime ?? total, 0, total)
    if (E - S < 1 / F) { warnings.push(`${label}的时间段为空或超出成片，已跳过`); continue }
    const wPct = parsePercent(p.width)
    const w = even(W * clamp(Number.isFinite(wPct) ? wPct : 30, 0.1, 400) / 100)
    const hPct = parsePercent(p.height)
    const h = even(Number.isFinite(hPct) && hPct > 0 ? H * hPct / 100 : w * ih / iw)
    const xp = parsePercent(p.xPos)
    const yp = parsePercent(p.yPos)
    const cx = W * (Number.isFinite(xp) ? xp : 50) / 100
    const cy = H * (Number.isFinite(yp) ? yp : 50) / 100
    const anim = resolveAnim({ start: S, end: E, animIn: p.animIn, animInDuration: p.animInDuration, animOut: p.animOut, animOutDuration: p.animOutDuration })
    pics.push({ idx: -1, path: localPath, w, h, x0: Math.round(cx - w / 2), y0: Math.round(cy - h / 2), S, E, opacity: clamp(p.opacity ?? 1, 0, 1), z: p.zIndex ?? (p.source === 'text' ? 100 : 0), order: j, label, anim })
  }
  pics.sort((a, b) => a.z - b.z || a.order - b.order)
  if (req.titles?.length) warnings.push(`titles[] 有 ${req.titles.length} 条原生文字，新渲染端不使用 drawtext，已忽略（文字应烘焙成 PNG 走 pictures）`)

  // 模糊
  const mosaics = (req.mosaics ?? []).map((raw, i) => {
    const pn = (v: unknown) => { const x = parsePercent(v as string | number); return Number.isFinite(x) ? x : 0 }
    const m = { ...raw, x: pn(raw.x), y: pn(raw.y), width: pn(raw.width), height: pn(raw.height) }
    const floorEven = (v: number) => Math.max(0, Math.floor(v / 2) * 2)
    const x = Math.min(floorEven(W * clamp(m.x, 0, 100) / 100), W - 2)
    const y = Math.min(floorEven(H * clamp(m.y, 0, 100) / 100), H - 2)
    const w = Math.min(even(W * clamp(m.width, 0, 100) / 100), floorEven(W - x))
    const h = Math.min(even(H * clamp(m.height, 0, 100) / 100), floorEven(H - y))
    const S = clamp(m.startTime, 0, total)
    const E = clamp(m.endTime ?? total, 0, total)
    const strength = clamp(m.blurStrength ?? 5, 0, 20)
    return { i, x, y, w, h, S, E, sigma: blurSigma(strength, H) }
  }).filter(m => {
    if (m.w < 2 || m.h < 2 || m.E - m.S < 1 / F) { warnings.push(`第${m.i + 1}个模糊区域为空或时间段为空，已跳过`); return false }
    return m.sigma > 0
  })

  // BGM / 人声
  interface PlanBgm { path: string; start: number; dur: number; audioStart: number; volume: number; fadeIn: number; fadeOut: number; label: string }
  const bgms: PlanBgm[] = []
  for (const [k, b] of (req.bgmList ?? []).entries()) {
    const label = `${b.track === 'vocals' ? '人声' : 'BGM'}第${k + 1}段`
    const src = resolveSource(b.audioUrl)
    if (!src) throw new RenderError(`${label}地址无效或文件不存在：${b.audioUrl}`, false)
    let localPath = src.path
    if (src.kind === 'remote') {
      localPath = path.join(opts.workDir, `bgm_${k}.${extOf(b.audioUrl) || 'mp3'}`)
      try { await downloadTo(src.url, localPath) } catch (e) { throw new RenderError(`${label}下载失败：${(e as Error).message}`) }
    }
    let info: ProbeResult
    try { info = await probeSource({ kind: 'local', url: b.audioUrl, path: localPath }) } catch (e) { throw new RenderError(`${label}无法读取：${(e as Error).message.split('\n')[0]}`, false) }
    if (!info.hasAudio) throw new RenderError(`${label}没有音轨`, false)
    const start = clamp(b.startTime ?? 0, 0, total)
    const audioStart = Math.max(0, b.audioStartTime ?? 0)
    const srcLeft = info.durationMs ? info.durationMs / 1000 - audioStart : Number.POSITIVE_INFINITY
    const dur = Math.min(b.duration, total - start, srcLeft)
    if (!(dur > 0.02)) { warnings.push(`${label}的时间段为空或超出素材长度，已跳过`); continue }
    let fadeIn = clamp(b.fadeInDuration ?? 0, 0, dur)
    let fadeOut = clamp(b.fadeOutDuration ?? 0, 0, dur)
    if (fadeIn + fadeOut > dur) { const f = dur / (fadeIn + fadeOut); fadeIn *= f; fadeOut *= f }
    bgms.push({ path: localPath, start, dur, audioStart, volume: clamp(b.volume ?? 1, 0, 10), fadeIn, fadeOut, label })
  }
  const probeMs = Date.now() - t0
  checkAbort()

  // ------------------------------------------------------------ 阶段 A：逐段归一化
  const t1 = Date.now()
  report('segments', 5)
  let cacheHits = 0
  const segFiles: Array<{ v: string; a: string }> = new Array(segs.length)
  const segWeight = segs.map(s => s.dur / total)
  const segDone = segs.map(() => 0)
  const segReport = () => report('segments', 5 + 40 * segDone.reduce((a, d, i) => a + d * segWeight[i]!, 0))
  const conc = clamp(Number(process.env.LIGHTEDIT_SEGMENT_CONCURRENCY || 2), 1, 8)
  let next = 0
  const worker = async () => {
    while (next < segs.length) {
      const i = next++
      const s = segs[i]!
      checkAbort()
      const padL = i > 0 ? cuts[i - 1]!.d / 2 : 0
      const padR = i < cuts.length ? cuts[i]!.d / 2 : 0
      const r = await normalizeSegment(s, { W, H, F, padL, padR, workDir: opts.workDir, cacheDir, signal: opts.signal, timeoutMs: timeLeft(), onRatio: x => { segDone[i] = x; segReport() } })
      cacheHits += r.hits
      segFiles[i] = { v: r.v, a: r.a }
      segDone[i] = 1
      segReport()
    }
  }
  await Promise.all(Array.from({ length: Math.min(conc, segs.length) }, worker))
  const segmentsMs = Date.now() - t1
  checkAbort()

  // ------------------------------------------------------------ 阶段 B：合成
  const t2 = Date.now()
  report('compose', 45)
  const inputs: string[] = []
  let inIdx = 0
  const vIn: number[] = []
  const aIn: number[] = []
  for (const f of segFiles) { inputs.push('-i', f.v); vIn.push(inIdx++) }
  for (const f of segFiles) { inputs.push('-i', f.a); aIn.push(inIdx++) }
  for (const p of pics) { inputs.push('-i', p.path); p.idx = inIdx++ }
  const bIn: number[] = []
  for (const b of bgms) {
    inputs.push(...(b.audioStart > 0 ? ['-ss', ffTime(b.audioStart)] : []), '-t', ffTime(b.dur + 0.05), '-i', b.path)
    bIn.push(inIdx++)
  }

  const g: string[] = []
  // 视频主轨
  segs.forEach((_, i) => g.push(`[${vIn[i]}:v]setpts=PTS-STARTPTS,fps=${F},settb=AVTB,format=yuv420p[sv${i}]`))
  let cur = 'sv0'
  let T = segs[0]!.dur
  for (let k = 0; k < cuts.length; k++) {
    const c = cuts[k]!
    const nxt = `sv${k + 1}`
    const out = `vx${k}`
    if (c.t) {
      const off = Math.max(0, T - c.d / 2)
      const xf = c.t.expr
        ? `xfade=transition=custom:duration=${n(c.d)}:offset=${n(off)}:expr='${c.t.expr}'`
        : `xfade=transition=${c.t.xfade}:duration=${n(c.d)}:offset=${n(off)}`
      if (c.t.needs444) g.push(`[${cur}]format=yuv444p[${out}a];[${nxt}]format=yuv444p[${out}b];[${out}a][${out}b]${xf},format=yuv420p[${out}]`)
      else g.push(`[${cur}][${nxt}]${xf}[${out}]`)
    } else {
      g.push(`[${cur}][${nxt}]concat=n=2:v=1:a=0[${out}]`)
    }
    cur = out
    T += segs[k + 1]!.dur
  }
  // 模糊
  for (const [i, m] of mosaics.entries()) {
    const en = `between(t,${n(m.S)},${n(m.E)})`
    g.push(`[${cur}]split=2[mb${i}][mm${i}];[mm${i}]crop=${m.w}:${m.h}:${m.x}:${m.y},gblur=sigma=${m.sigma}:steps=2[mk${i}];[mb${i}][mk${i}]overlay=x=${m.x}:y=${m.y}:enable='${en}'[mo${i}]`)
    cur = `mo${i}`
  }
  // 图片 / 文字
  for (const [j, p] of pics.entries()) {
    const a = buildAnimFilters({ w: p.w, h: p.h, x0: p.x0, y0: p.y0, start: p.S, end: p.E, anim: p.anim, label: p.label })
    warnings.push(...a.warnings)
    const chain = [
      'format=rgba',
      `scale=${p.w}:${p.h}:flags=lanczos`,
      ...(p.opacity < 1 ? [`colorchannelmixer=aa=${n(p.opacity)}`] : []),
      'loop=loop=-1:size=1:start=0',
      `setpts=N/${F}/TB+${n(p.S)}/TB`,
      `trim=end=${n(p.E)}`,
      ...a.frameFilters
    ]
    g.push(`[${p.idx}:v]${chain.join(',')}[pp${j}]`)
    g.push(`[${cur}][pp${j}]overlay=x='${a.x}':y='${a.y}':eof_action=pass:enable='between(t,${n(p.S)},${n(p.E)})'[po${j}]`)
    cur = `po${j}`
  }
  g.push(`[${cur}]format=yuv420p[vout]`)

  // 音频
  if (segs.length === 1) g.push(`[${aIn[0]}:a]anull[am]`)
  else g.push(`${aIn.map(i => `[${i}:a]`).join('')}concat=n=${segs.length}:v=0:a=1[am]`)
  if (bgms.length) {
    bgms.forEach((b, k) => {
      const fx = [
        'aresample=48000', 'aformat=sample_fmts=fltp:channel_layouts=stereo', 'asetpts=PTS-STARTPTS',
        `apad=whole_dur=${n(b.dur)}`, `atrim=duration=${n(b.dur)}`, `volume=${n(b.volume)}`,
        ...(b.fadeIn > 0 ? [`afade=t=in:st=0:d=${n(b.fadeIn)}`] : []),
        ...(b.fadeOut > 0 ? [`afade=t=out:st=${n(b.dur - b.fadeOut)}:d=${n(b.fadeOut)}`] : []),
        ...(b.start > 0 ? [`adelay=delays=${Math.round(b.start * 1000)}:all=1`] : [])
      ]
      g.push(`[${bIn[k]}:a]${fx.join(',')}[bg${k}]`)
    })
    g.push(`[am]${bgms.map((_, k) => `[bg${k}]`).join('')}amix=inputs=${bgms.length + 1}:duration=first:dropout_transition=0:normalize=0,alimiter=limit=0.98:level=0:latency=1[aout]`)
  } else {
    g.push('[am]anull[aout]')
  }

  const graphPath = path.join(opts.workDir, 'graph.txt')
  await writeFile(graphPath, g.join(';\n'), 'utf8')
  if (process.env.LIGHTEDIT_DEBUG_GRAPH) await writeFile(process.env.LIGHTEDIT_DEBUG_GRAPH, `${inputs.join(' ')}\n\n${g.join(';\n')}`, 'utf8').catch(() => {})
  const graphArgs = (await ffmpegMajorVersion()) >= 7 ? ['-/filter_complex', graphPath] : ['-filter_complex_script', graphPath]
  const x264Preset = process.env.LIGHTEDIT_X264_PRESET || 'veryfast'
  const args = [
    ...inputs, ...graphArgs,
    '-map', '[vout]', '-map', '[aout]',
    '-c:v', 'libx264', '-preset', x264Preset, '-b:v', `${bitrate}k`, '-maxrate', `${Math.round(bitrate * 1.25)}k`, '-bufsize', `${bitrate * 2}k`,
    '-r', String(F), '-g', String(F * 2), '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '2',
    '-t', ffTime(total), '-movflags', '+faststart', '-y', opts.outPath
  ]
  await runFfmpeg(args, {
    totalDurationMs: total * 1000, timeoutMs: timeLeft(), signal: opts.signal, logLevel: 'error',
    onProgress: pr => report('compose', 45 + 50 * (pr.ratio ?? 0))
  })
  const composeMs = Date.now() - t2
  report('compose', 95)
  return { warnings: [...new Set(warnings)], totalSec: total, width: W, height: H, fps: F, bitrateKbps: bitrate, timings: { probeMs, segmentsMs, composeMs }, cacheHits }
}

// ------------------------------------------------------------ 阶段 A 实现

function srcKey(src: MediaSourceRef): string {
  if (src.kind === 'local') {
    try { const st = statSync(src.path); return `${src.path}|${st.size}|${st.mtimeMs}` } catch { return src.path }
  }
  return src.url
}

/** 画布适配：源与画布宽高比相差 ≤5% 拉伸铺满；否则等比缩小居中、黑边（与原版 buildFitTransform 一致）；源尺寸未知铺满 */
export function fitFilter(srcW: number | null, srcH: number | null, W: number, H: number): string {
  if (!srcW || !srcH) return `scale=${W}:${H}:flags=bicubic`
  const ratio = (srcW / srcH) / (W / H)
  if (Math.abs(ratio - 1) <= 0.05) return `scale=${W}:${H}:flags=bicubic`
  return `scale=${W}:${H}:force_original_aspect_ratio=decrease:force_divisible_by=2:flags=bicubic,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=black`
}

async function normalizeSegment(s: PlanSegment, o: { W: number; H: number; F: number; padL: number; padR: number; workDir: string; cacheDir: string | null; signal?: AbortSignal; timeoutMs: number; onRatio: (x: number) => void }) {
  const srcDur = s.info.durationMs ? s.info.durationMs / 1000 : null
  const availB = Math.min(o.padL, s.start)
  const availA = srcDur !== null ? Math.min(o.padR, Math.max(0, srcDur - s.end - 0.02)) : 0
  const extStart = s.start - availB
  const extLen = s.end + availA - extStart
  const V = s.dur + o.padL + o.padR
  const tpadStart = o.padL - availB
  const tpadStop = o.padR - availA
  const key = srcKey(s.src)
  const vHash = createHash('md5').update(`v${RENDER_VERSION}|${key}|${n(extStart)}|${n(extLen)}|${o.W}|${o.H}|${o.F}|${n(tpadStart)}|${n(tpadStop)}`).digest('hex')
  const aHash = createHash('md5').update(`a${RENDER_VERSION}|${key}|${n(s.start)}|${n(s.end)}|${n(s.volume)}|${n(s.fadeIn)}|${n(s.fadeOut)}|${s.info.hasAudio}`).digest('hex')
  const dir = o.cacheDir ?? o.workDir
  const vPath = path.join(dir, `v_${vHash}.mkv`)
  const aPath = path.join(dir, `a_${aHash}.wav`)
  let hits = 0
  const remote = remoteInputArgs(s.src)
  const attempts = s.src.kind === 'remote' ? 3 : 1

  const runWithRetry = async (args: string[], dur: number, weight: [number, number]) => {
    let last: unknown
    for (let i = 0; i < attempts; i++) {
      try {
        await runFfmpeg(args, { totalDurationMs: dur * 1000, timeoutMs: o.timeoutMs, signal: o.signal, logLevel: 'error', onProgress: p => o.onRatio(weight[0] + weight[1] * (p.ratio ?? 0)) })
        return
      } catch (e) {
        last = e
        if ((e as { reason?: string }).reason === 'aborted' || (e as { reason?: string }).reason === 'timeout') break
      }
    }
    throw new RenderError(`第${s.index + 1}个片段处理失败：${(last as Error).message}`)
  }

  if (o.cacheDir && existsSync(vPath)) {
    hits++
    await touch(vPath)
  } else {
    const tmp = path.join(o.workDir, `v_${vHash}.part.mkv`)
    const vf = [
      'setpts=PTS-STARTPTS', `fps=${o.F}`, fitFilter(s.info.width, s.info.height, o.W, o.H), 'setsar=1', 'format=yuv420p',
      ...(tpadStart > 0.001 || tpadStop > 0.001 ? [`tpad=start_mode=clone:start_duration=${n(tpadStart)}:stop_mode=clone:stop_duration=${n(tpadStop)}`] : []),
      `trim=duration=${n(V)}`, 'setpts=PTS-STARTPTS'
    ].join(',')
    await runWithRetry([
      ...remote, '-ss', ffTime(extStart), '-t', ffTime(extLen + 0.1), '-i', s.src.path,
      '-map', '0:v:0', '-an', '-sn', '-dn', '-vf', vf,
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '15', '-g', String(o.F), '-bf', '0', '-pix_fmt', 'yuv420p', '-y', tmp
    ], V, [0, 0.8])
    await moveInto(tmp, vPath)
  }

  if (o.cacheDir && existsSync(aPath)) {
    hits++
    await touch(aPath)
  } else {
    const tmp = path.join(o.workDir, `a_${aHash}.part.wav`)
    const af = [
      'aresample=48000', 'aformat=sample_fmts=fltp:channel_layouts=stereo', 'asetpts=PTS-STARTPTS',
      `apad=whole_dur=${n(s.dur)}`, `atrim=duration=${n(s.dur)}`, `volume=${n(s.volume)}`,
      ...(s.fadeIn > 0 ? [`afade=t=in:st=0:d=${n(s.fadeIn)}`] : []),
      ...(s.fadeOut > 0 ? [`afade=t=out:st=${n(s.dur - s.fadeOut)}:d=${n(s.fadeOut)}`] : []),
      ...(s.volume > 1 ? ['alimiter=limit=0.98:level=0:latency=1'] : [])
    ].join(',')
    const input = s.info.hasAudio
      ? [...remote, '-ss', ffTime(s.start), '-t', ffTime(s.dur + 0.1), '-i', s.src.path, '-map', '0:a:0']
      : ['-f', 'lavfi', '-t', ffTime(s.dur), '-i', 'anullsrc=r=48000:cl=stereo', '-map', '0:a']
    await runWithRetry([...input, '-vn', '-sn', '-af', af, '-c:a', 'pcm_f32le', '-ar', '48000', '-ac', '2', '-y', tmp], s.dur, [0.8, 0.2])
    await moveInto(tmp, aPath)
  }
  o.onRatio(1)
  // 不缓存时中间文件在 workDir，随临时目录一起删除
  return { v: vPath, a: aPath, hits }
}

/** 临时文件移入缓存目录：同盘 rename，跨盘复制后删除 */
async function moveInto(src: string, dest: string) {
  if (src === dest) return
  try { await rename(src, dest); return } catch { /* 跨盘 */ }
  await copyFile(src, `${dest}.part`)
  await rename(`${dest}.part`, dest)
  await rm(src, { force: true }).catch(() => {})
}

async function touch(p: string) {
  const now = new Date()
  await utimes(p, now, now).catch(() => {})
}

/** 清理阶段 A 缓存：删除超过 maxAgeHours 未使用的文件；总量超过 maxBytes 时从最旧的开始删 */
export async function cleanRenderCache(opts: { dir?: string; maxAgeHours?: number; maxBytes?: number } = {}) {
  const dir = opts.dir ?? path.join(mediaDir(), '.render-cache')
  if (!existsSync(dir)) return { removed: 0 }
  const maxAge = (opts.maxAgeHours ?? Number(process.env.LIGHTEDIT_RENDER_CACHE_HOURS || 48)) * 3600_000
  const maxBytes = opts.maxBytes ?? Number(process.env.LIGHTEDIT_RENDER_CACHE_MAX_MB || 5120) * 1024 * 1024
  const files = []
  for (const name of await readdir(dir)) {
    const p = path.join(dir, name)
    try { const st = await stat(p); if (st.isFile()) files.push({ p, mtime: st.mtimeMs, size: st.size }) } catch { /* ignore */ }
  }
  files.sort((a, b) => a.mtime - b.mtime)
  let total = files.reduce((a, f) => a + f.size, 0)
  let removed = 0
  const now = Date.now()
  for (const f of files) {
    const stale = now - f.mtime > maxAge || /\.part(\.|$)/.test(f.p) && now - f.mtime > 3600_000
    if (stale || total > maxBytes) {
      await rm(f.p, { force: true }).catch(() => {})
      total -= f.size
      removed++
    }
  }
  return { removed }
}
