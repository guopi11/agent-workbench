/**
 * FFmpeg / ffprobe 工具（轻加工渲染、媒体合成、ffprobe 探测、字幕与人声分离 mock 共用）。
 *
 * 本文件不依赖 Nitro 运行时，种子脚本（tsx）里也能直接 import。
 * 路径读取顺序：process.env（运行时）→ runtimeConfig（构建时写入，生产用 NUXT_ 前缀覆盖）→ PATH 里的 ffmpeg / ffprobe。
 *
 * 滤镜参数转义：FFmpeg 的 filtergraph 有两层转义（filtergraph 层：\ ' [ ] , ;；选项层：\ ' :），
 * 拼滤镜时请用 filterArgs() / filterValue()，不要手写引号。示例：
 *   const vf = `drawtext=${filterArgs({ fontfile: fontFile(), text: '他说：「别走」', fontsize: 40, fontcolor: 'white', x: '(w-tw)/2', y: 80, expansion: 'none' })}`
 */
import { spawn, execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

// ------------------------------------------------------------------ 配置

/** 读运行时配置：先 process.env，再 runtimeConfig（Nitro 外调用时没有 runtimeConfig） */
export function readMediaConfig(envName: string, runtimeKey: string): string {
  const fromEnv = process.env[envName]
  if (fromEnv) return fromEnv
  try {
    // 种子脚本（tsx）里 useRuntimeConfig 不存在，typeof 不会抛错
    if (typeof useRuntimeConfig === 'function') {
      const v = (useRuntimeConfig() as Record<string, unknown>)[runtimeKey]
      if (v !== undefined && v !== null && String(v) !== '') return String(v)
    }
  } catch { /* 不在 Nitro 请求上下文 */ }
  return ''
}

/** ffmpeg 可执行文件路径（FFMPEG_PATH → runtimeConfig.ffmpegPath → PATH 里的 ffmpeg） */
export function ffmpegPath(): string {
  return readMediaConfig('FFMPEG_PATH', 'ffmpegPath') || 'ffmpeg'
}

/** ffprobe 可执行文件路径（FFPROBE_PATH → runtimeConfig.ffprobePath → 与 ffmpeg 同目录 → PATH） */
export function ffprobePath(): string {
  const p = readMediaConfig('FFPROBE_PATH', 'ffprobePath')
  if (p) return p
  const ff = ffmpegPath()
  if (ff !== 'ffmpeg') {
    const guess = ff.replace(/ffmpeg(\.exe)?$/i, (_m, ext) => `ffprobe${ext ?? ''}`)
    if (guess !== ff && existsSync(guess)) return guess
  }
  return 'ffprobe'
}

// ------------------------------------------------------------------ 运行 ffmpeg

export interface FfmpegProgress {
  /** 已输出的媒体时间（毫秒），来自 -progress 的 out_time_us */
  outTimeMs: number
  /** 0~1；只有传了 totalDurationMs 才有 */
  ratio?: number
  frame?: number
  /** 如 "2.35x" */
  speed?: string
  /** continue / end */
  state: string
}

export interface RunFfmpegOptions {
  /** 进度回调（按 -progress 的输出块触发，约每 0.5 秒一次） */
  onProgress?: (p: FfmpegProgress) => void
  /** 用于计算 ratio 的总时长（毫秒） */
  totalDurationMs?: number
  /** 超时（毫秒），到点杀进程；默认 30 分钟 */
  timeoutMs?: number
  signal?: AbortSignal
  cwd?: string
  /** 默认 warning；传 error 可减少 stderr 噪音 */
  logLevel?: 'quiet' | 'error' | 'warning' | 'info'
}

export interface RunFfmpegResult {
  code: number
  /** stderr 最后 4KB */
  stderrTail: string
  elapsedMs: number
}

export class FfmpegError extends Error {
  constructor(message: string, readonly code: number | null, readonly stderrTail: string, readonly reason: 'exit' | 'timeout' | 'aborted' | 'spawn') {
    super(message)
    this.name = 'FfmpegError'
  }
}

const STDERR_TAIL = 4096

/**
 * 运行 ffmpeg。自动加上 -hide_banner -nostdin -progress pipe:1 -nostats -loglevel <level>，
 * 调用方只需给输入输出参数（需要覆盖输出文件时自己加 -y）。
 * 非 0 退出码、超时、取消都会抛 FfmpegError（message 带 stderr 尾部，可直接写进 errorMessage）。
 */
export function runFfmpeg(args: string[], opts: RunFfmpegOptions = {}): Promise<RunFfmpegResult> {
  const started = Date.now()
  const full = ['-hide_banner', '-nostdin', '-progress', 'pipe:1', '-nostats', '-loglevel', opts.logLevel ?? 'warning', ...args]
  return new Promise((resolve, reject) => {
    let stderr = ''
    let stdoutBuf = ''
    let block: Record<string, string> = {}
    let settled = false
    let killedFor: 'timeout' | 'aborted' | null = null
    const child = spawn(ffmpegPath(), full, { cwd: opts.cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })

    const finish = (err: Error | null, code = 0) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      opts.signal?.removeEventListener('abort', onAbort)
      if (err) reject(err)
      else resolve({ code, stderrTail: stderr, elapsedMs: Date.now() - started })
    }
    const kill = (why: 'timeout' | 'aborted') => {
      killedFor = why
      child.kill('SIGKILL')
    }
    const onAbort = () => kill('aborted')
    const timer = setTimeout(() => kill('timeout'), opts.timeoutMs ?? 30 * 60_000)
    if (opts.signal) {
      if (opts.signal.aborted) kill('aborted')
      else opts.signal.addEventListener('abort', onAbort, { once: true })
    }

    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (s: string) => {
      stderr += s
      if (stderr.length > STDERR_TAIL * 2) stderr = stderr.slice(-STDERR_TAIL)
    })
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (s: string) => {
      stdoutBuf += s
      let idx: number
      while ((idx = stdoutBuf.indexOf('\n')) >= 0) {
        const line = stdoutBuf.slice(0, idx).trim()
        stdoutBuf = stdoutBuf.slice(idx + 1)
        const eq = line.indexOf('=')
        if (eq <= 0) continue
        const k = line.slice(0, eq)
        const v = line.slice(eq + 1)
        block[k] = v
        if (k === 'progress') {
          const us = Number(block.out_time_us ?? block.out_time_ms ?? 0) // out_time_ms 历史上其实也是微秒
          const outTimeMs = Number.isFinite(us) && us > 0 ? Math.round(us / 1000) : 0
          const p: FfmpegProgress = { outTimeMs, state: v, frame: block.frame ? Number(block.frame) : undefined, speed: block.speed }
          if (opts.totalDurationMs) p.ratio = Math.max(0, Math.min(1, outTimeMs / opts.totalDurationMs))
          try { opts.onProgress?.(p) } catch { /* 回调异常不影响进程 */ }
          block = {}
        }
      }
    })
    child.on('error', e => finish(new FfmpegError(`无法启动 ffmpeg（${ffmpegPath()}）：${e.message}`, null, '', 'spawn')))
    child.on('close', code => {
      const tail = stderr.slice(-STDERR_TAIL)
      stderr = tail
      if (killedFor === 'timeout') return finish(new FfmpegError(`ffmpeg 超时（${opts.timeoutMs ?? 1800000}ms）已终止\n${tail}`, code, tail, 'timeout'))
      if (killedFor === 'aborted') return finish(new FfmpegError('ffmpeg 已取消', code, tail, 'aborted'))
      if (code !== 0) return finish(new FfmpegError(`ffmpeg 退出码 ${code}\n${tail}`, code, tail, 'exit'))
      finish(null, 0)
    })
  })
}

// ------------------------------------------------------------------ ffprobe

export interface ProbeResult {
  /** 容器时长（毫秒）；图片为 null */
  durationMs: number | null
  width: number | null
  height: number | null
  /** 视频帧率（avg_frame_rate） */
  fps: number | null
  hasVideo: boolean
  hasAudio: boolean
  videoCodec: string | null
  audioCodec: string | null
  audioChannels: number | null
  sampleRate: number | null
  /** 旋转角度（手机竖拍视频常见 90/-90）；width/height 已按旋转交换 */
  rotation: number
  formatName: string | null
  bitRate: number | null
  sizeBytes: number | null
}

/** 用 ffprobe 读取时长、宽高、帧率、音轨。pathOrUrl 可以是本地路径或 http(s) 地址（远程地址 30 秒超时） */
export async function probe(pathOrUrl: string, timeoutMs = 30_000): Promise<ProbeResult> {
  const { stdout } = await execFileAsync(ffprobePath(), ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', pathOrUrl], { timeout: timeoutMs, maxBuffer: 16 << 20, windowsHide: true })
  const j = JSON.parse(stdout) as { streams?: Array<Record<string, any>>; format?: Record<string, any> }
  const streams = j.streams ?? []
  const v = streams.find(s => s.codec_type === 'video' && !(s.disposition?.attached_pic))
    ?? streams.find(s => s.codec_type === 'video')
  const a = streams.find(s => s.codec_type === 'audio')
  const num = (x: unknown) => (x === undefined || x === null || x === 'N/A' || x === '' ? null : Number(x))
  const rate = (r?: string) => {
    if (!r || r === '0/0') return null
    const [n, d] = r.split('/').map(Number)
    return d ? Math.round((n! / d) * 1000) / 1000 : n ?? null
  }
  let rotation = 0
  const sideRot = v?.side_data_list?.find((d: any) => d.rotation !== undefined)?.rotation
  if (sideRot !== undefined) rotation = Number(sideRot)
  else if (v?.tags?.rotate) rotation = Number(v.tags.rotate)
  let width = num(v?.width)
  let height = num(v?.height)
  if (Math.abs(rotation) % 180 === 90 && width && height) [width, height] = [height, width]
  const formatName = j.format?.format_name ?? null
  const isImage = !!v && !a && (/image2|png_pipe|jpeg_pipe|webp_pipe|gif|bmp_pipe/.test(formatName ?? '') || v.codec_name === 'png' || v.codec_name === 'mjpeg') && (num(v.nb_frames) ?? 1) <= 1
  const durSec = num(j.format?.duration) ?? num(v?.duration) ?? num(a?.duration)
  return {
    durationMs: isImage || durSec === null ? null : Math.round(durSec * 1000),
    width, height,
    fps: isImage ? null : rate(v?.avg_frame_rate) ?? rate(v?.r_frame_rate),
    hasVideo: !!v, hasAudio: !!a,
    videoCodec: v?.codec_name ?? null, audioCodec: a?.codec_name ?? null,
    audioChannels: num(a?.channels), sampleRate: num(a?.sample_rate),
    rotation, formatName,
    bitRate: num(j.format?.bit_rate), sizeBytes: num(j.format?.size)
  }
}

// ------------------------------------------------------------------ 构建能力探测（结果缓存在进程内）

let filtersCache: Promise<Set<string>> | null = null
let xfadeCache: Promise<string[]> | null = null

/** 当前 FFmpeg 构建支持的滤镜名集合 */
export function listFilters(): Promise<Set<string>> {
  filtersCache ??= execFileAsync(ffmpegPath(), ['-hide_banner', '-filters'], { maxBuffer: 16 << 20, windowsHide: true }).then(({ stdout }) => {
    const set = new Set<string>()
    for (const line of stdout.split('\n')) {
      const m = /^\s*[TSC.]{2,3}\s+(\w+)\s+\S+->\S+/.exec(line)
      if (m) set.add(m[1]!)
    }
    return set
  }).catch(e => { filtersCache = null; throw e })
  return filtersCache
}

export async function hasFilter(name: string): Promise<boolean> {
  return (await listFilters()).has(name)
}

/**
 * 解析 `ffmpeg -hide_banner -h filter=xfade`，得到当前构建支持的转场名（不含 custom）。
 * FFmpeg 9.x 有 58 种；Docker 里 Debian bookworm 的 FFmpeg 5.1 少 cover / reveal / wind 等，二期按这个列表降级。
 */
export function listXfadeTransitions(): Promise<string[]> {
  xfadeCache ??= execFileAsync(ffmpegPath(), ['-hide_banner', '-h', 'filter=xfade'], { maxBuffer: 4 << 20, windowsHide: true }).then(({ stdout }) => {
    const out: string[] = []
    let inTransition = false
    for (const line of stdout.split('\n')) {
      if (/^\s{2,4}transition\s+<int>/.test(line)) { inTransition = true; continue }
      if (!inTransition) continue
      const m = /^\s{5,}([a-z0-9_]+)\s+-?\d+\s/.exec(line)
      if (m) { if (m[1] !== 'custom') out.push(m[1]!); continue }
      if (/^\s{2,4}\S/.test(line)) break // 下一个选项
    }
    return out
  }).catch(e => { xfadeCache = null; throw e })
  return xfadeCache
}

// ------------------------------------------------------------------ 字体与转义

const FONT_CANDIDATES = [
  'C:\\Windows\\Fonts\\msyh.ttc',
  'C:\\Windows\\Fonts\\simhei.ttf',
  '/usr/share/fonts/truetype/wqy/wqy-microhei.ttc',
  '/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc',
  '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc'
]
let fontCache: string | null | undefined

/**
 * drawtext 可用的中文字体文件：MEDIA_FONT_FILE → Windows 微软雅黑 → Linux 文泉驿微米黑（Dockerfile 安装 fonts-wqy-microhei）。
 * 都找不到时返回 null（drawtext 不传 fontfile 会用 fontconfig 默认字体，中文可能显示成方框）。
 */
export function fontFile(): string | null {
  if (fontCache !== undefined) return fontCache
  const configured = readMediaConfig('MEDIA_FONT_FILE', 'mediaFontFile')
  fontCache = [configured, ...FONT_CANDIDATES].find(p => p && existsSync(p)) || null
  return fontCache
}

/**
 * 把任意字符串转义成可以直接写进 filtergraph 的选项值（不加引号）：
 * 先做选项层转义（\ ' : 前加反斜杠），再做 filtergraph 层转义（\ ' [ ] , ; 前加反斜杠）。
 * 例：C:/Windows/Fonts/msyh.ttc → C\\\:/Windows/Fonts/msyh.ttc
 */
export function filterValue(v: string | number | boolean): string {
  const s = String(v)
  const level1 = s.replace(/[\\':]/g, c => `\\${c}`)
  return level1.replace(/[\\'[\],;]/g, c => `\\${c}`)
}

/** 文件路径用于滤镜参数（fontfile、movie、subtitles 等）：反斜杠改正斜杠，盘符冒号转义 */
export function filterPath(p: string): string {
  return filterValue(p.replace(/\\/g, '/'))
}

/**
 * drawtext 的 text 值。默认配合 expansion=none 使用（filterArgs 不会自动加）；
 * 如果需要 %{pts} 之类的展开（expansion=normal），传 keepExpansion=true，此时文字里的 % 会被转义成 \%。
 */
export function drawtextText(text: string, keepExpansion = false): string {
  const s = keepExpansion ? text.replace(/\\/g, '\\\\').replace(/%/g, '\\%') : text
  return filterValue(s)
}

/**
 * 把选项对象拼成 `k1=v1:k2=v2`，值逐个转义（undefined / null 跳过）。
 * key 以 `raw:` 开头时值不转义（用于已经手工转义好的值，如 `raw:text`）。
 * fontfile / textfile 自动按路径处理。
 */
export function filterArgs(opts: Record<string, string | number | boolean | null | undefined>): string {
  return Object.entries(opts)
    .filter(([, v]) => v !== undefined && v !== null)
    .map(([k, v]) => {
      if (k.startsWith('raw:')) return `${k.slice(4)}=${v}`
      if (k === 'fontfile' || k === 'textfile') return `${k}=${filterPath(String(v))}`
      return `${k}=${filterValue(v as string | number | boolean)}`
    })
    .join(':')
}

/**
 * 测音频 RMS（dBFS）。pan 为 pan 滤镜的声道表达式，例如
 *   中置（人声）：'mono|c0=0.5*c0+0.5*c1'   两侧（音乐）：'mono|c0=0.5*c0-0.5*c1'   左声道：'mono|c0=c0'
 * 返回 -Infinity 表示完全静音。
 */
export async function measureRmsDb(input: string, opts: { startSec?: number; durationSec?: number; pan?: string } = {}): Promise<number> {
  const af = [opts.pan ? `pan=${opts.pan}` : null, 'astats=measure_perchannel=none:measure_overall=RMS_level'].filter(Boolean).join(',')
  const args = [
    ...(opts.startSec !== undefined ? ['-ss', ffTime(opts.startSec)] : []),
    ...(opts.durationSec !== undefined ? ['-t', ffTime(opts.durationSec)] : []),
    '-i', input, '-vn', '-af', af, '-f', 'null', '-'
  ]
  const { stderrTail } = await runFfmpeg(args, { logLevel: 'info', timeoutMs: 120_000 })
  const all = [...stderrTail.matchAll(/RMS level dB:\s*(-?inf|-?[\d.]+)/gi)]
  const last = all.at(-1)?.[1]
  if (!last) throw new Error(`没有读到 RMS：${stderrTail.slice(-300)}`)
  return /inf/i.test(last) ? Number.NEGATIVE_INFINITY : Number(last)
}

/** 秒数格式化成 ffmpeg 时间参数（保留 3 位小数） */
export function ffTime(sec: number): string {
  return (Math.max(0, Math.round(sec * 1000)) / 1000).toFixed(3)
}
