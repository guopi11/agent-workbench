/**
 * 媒体合成（mock 生成器、种子数据、二期 AI 视频 mock、人声分离 / 字幕识别 mock 共用）。全部用本机 FFmpeg 生成，不依赖外部服务。
 *
 * 视频的音频按「可分离」方式构造（立体声）：
 * - 人声 V：随台词节奏起落的单频调制音，两声道完全同相（中置）
 * - 音乐 M：和弦，两声道反相（L = V + M，R = V − M）
 * 所以人声分离 mock 用「中置 = (L+R)/2」得到人声、「两侧 = (L−R)/2」得到音乐，两者能完全分开：
 *   人声：pan=mono|c0=0.5*c0+0.5*c1      音乐：pan=mono|c0=0.5*c0-0.5*c1
 * 台词时间轴写进 MediaFile.meta.transcript（[{startMs,endMs,text}]），字幕识别 mock 直接当识别结果。
 */
import { createHash } from 'node:crypto'
import path from 'node:path'
import { filterArgs, fontFile, ffTime, runFfmpeg } from './ffmpeg'
import { resolveMediaPath, saveFile, withTempDir, type MediaFileDto, type SaveMediaOptions } from './media'

// ------------------------------------------------------------------ 类型

export interface TranscriptLine {
  startMs: number
  endMs: number
  text: string
}

export type BgmStyle = 'calm' | 'tense' | 'upbeat' | 'sad' | 'epic' | 'romantic' | 'suspense' | 'electronic'
export const BGM_STYLES: BgmStyle[] = ['calm', 'tense', 'upbeat', 'sad', 'epic', 'romantic', 'suspense', 'electronic']

export interface SynthVideoOptions {
  width: number
  height: number
  durationSec: number
  title: string
  subtitle?: string
  /** 渐变两端颜色，如 ['#ff7a45', '#ffd666']；不传按标题哈希选一组 */
  colors?: [string, string]
  /** 背景图（本地路径或 /media/ 地址），给了就不用渐变 */
  backgroundImage?: string
  /** 台词：字符串数组时自动排时间；也可以直接给时间轴 */
  voiceLines?: Array<string | TranscriptLine>
  /** 是否叠加背景音乐（两侧声道），默认 true */
  music?: boolean
  /** 背景音乐风格，默认按标题哈希选 */
  musicStyle?: BgmStyle
  fps?: number
  /** 人声基频（Hz），默认 220 */
  voiceFreq?: number
  /** 是否在右下角显示时间码，默认 true */
  timecode?: boolean
}

export interface SynthImageOptions {
  width: number
  height: number
  title: string
  subtitle?: string
  colors?: [string, string]
}

export interface SynthAudioOptions {
  durationSec: number
  style: BgmStyle
  /** mp3（默认）或 m4a */
  format?: 'mp3' | 'm4a'
}

/** 保存相关参数（与 media.ts 的 SaveMediaOptions 相同，去掉 ext） */
export type SynthSaveOptions = Omit<SaveMediaOptions, 'ext' | 'probe'>

// ------------------------------------------------------------------ 配色与排版

export const PALETTES: Array<[string, string]> = [
  ['#ff7a45', '#ffd666'], ['#36cfc9', '#597ef7'], ['#9254de', '#f759ab'], ['#73d13d', '#13c2c2'],
  ['#ff4d4f', '#ffa940'], ['#2f54eb', '#85a5ff'], ['#eb2f96', '#ffadd2'], ['#fa8c16', '#fadb14'],
  ['#1d39c4', '#13c2c2'], ['#5b8c00', '#d3f261'], ['#531dab', '#ff85c0'], ['#262626', '#8c8c8c']
]

function hashNum(s: string): number {
  return createHash('md5').update(s).digest().readUInt32BE(0)
}

export function paletteFor(key: string): [string, string] {
  return PALETTES[hashNum(key) % PALETTES.length]!
}

const isCjk = (ch: string) => /[\u2e80-\u9fff\uac00-\ud7af\u3000-\u303f\uff00-\uffef]/.test(ch)

/** 按画面宽度粗略折行（中日韩按字、西文按词） */
export function wrapText(text: string, maxWidthPx: number, fontSize: number): string {
  const lines: string[] = []
  for (const para of text.split('\n')) {
    let line = ''
    let w = 0
    const tokens = para.match(/[\u2e80-\u9fff\uac00-\ud7af\u3000-\u303f\uff00-\uffef]|[^\s\u2e80-\u9fff\uac00-\ud7af\u3000-\u303f\uff00-\uffef]+|\s+/g) ?? []
    for (const tok of tokens) {
      const tw = [...tok].reduce((a, ch) => a + (isCjk(ch) ? fontSize : fontSize * 0.55), 0)
      if (w + tw > maxWidthPx && line.trim()) {
        lines.push(line.trimEnd())
        line = /^\s+$/.test(tok) ? '' : tok
        w = /^\s+$/.test(tok) ? 0 : tw
      } else {
        line += tok
        w += tw
      }
    }
    if (line.trim()) lines.push(line.trimEnd())
  }
  return lines.join('\n')
}

/** 把字符串台词排进时间线：从 0.6 秒开始，每句按字数估算时长，句间留 0.5 秒，放不下时等比压缩 */
export function layoutTranscript(lines: Array<string | TranscriptLine>, durationSec: number): TranscriptLine[] {
  if (!lines.length) return []
  if (typeof lines[0] !== 'string') return (lines as TranscriptLine[]).filter(l => l.endMs > l.startMs && l.startMs < durationSec * 1000)
  const texts = lines as string[]
  const natural = texts.map(t => {
    const cjk = [...t].filter(isCjk).length
    const words = t.replace(/[\u2e80-\u9fff]/g, ' ').split(/\s+/).filter(Boolean).length
    return Math.min(4.5, Math.max(1.4, cjk * 0.22 + words * 0.38))
  })
  const gap = 0.5
  const start = 0.6
  const avail = Math.max(1, durationSec - start - 0.4)
  const need = natural.reduce((a, b) => a + b, 0) + gap * (texts.length - 1)
  const scale = need > avail ? avail / need : 1
  // 时长有富余时，把句子均匀铺开
  const extraGap = need < avail ? (avail - need) / Math.max(1, texts.length) : 0
  const out: TranscriptLine[] = []
  let t = start
  texts.forEach((text, i) => {
    const d = natural[i]! * scale
    out.push({ startMs: Math.round(t * 1000), endMs: Math.round((t + d) * 1000), text })
    t += d + gap * scale + extraGap
  })
  return out
}

// ------------------------------------------------------------------ 音频表达式

/** 各风格的和弦进行（Hz）、每小节秒数、节拍强度 */
const STYLE_DEF: Record<BgmStyle, { chords: number[][]; bar: number; beat: number; pulse: number; harmonics: number; tremolo?: number }> = {
  calm: { chords: [[261.6, 329.6, 392.0], [220.0, 261.6, 329.6], [174.6, 220.0, 261.6], [196.0, 246.9, 293.7]], bar: 3.4, beat: 0.85, pulse: 0.15, harmonics: 0 },
  tense: { chords: [[220.0, 261.6, 329.6], [207.7, 246.9, 311.1], [196.0, 233.1, 293.7], [207.7, 246.9, 311.1]], bar: 2.0, beat: 0.25, pulse: 0.65, harmonics: 0.3 },
  upbeat: { chords: [[293.7, 370.0, 440.0], [329.6, 415.3, 493.9], [246.9, 311.1, 370.0], [220.0, 277.2, 329.6]], bar: 2.0, beat: 0.5, pulse: 0.55, harmonics: 0.2 },
  sad: { chords: [[220.0, 261.6, 329.6], [174.6, 220.0, 261.6], [130.8, 164.8, 196.0], [164.8, 196.0, 246.9]], bar: 4.0, beat: 1.0, pulse: 0.1, harmonics: 0 },
  epic: { chords: [[110.0, 164.8, 220.0], [87.3, 130.8, 174.6], [130.8, 196.0, 261.6], [98.0, 146.8, 196.0]], bar: 2.4, beat: 0.6, pulse: 0.6, harmonics: 0.45 },
  romantic: { chords: [[261.6, 329.6, 392.0, 493.9], [220.0, 261.6, 329.6, 392.0], [174.6, 220.0, 261.6, 329.6], [196.0, 246.9, 293.7, 349.2]], bar: 3.0, beat: 0.75, pulse: 0.2, harmonics: 0.1 },
  suspense: { chords: [[233.1, 277.2, 329.6], [220.0, 261.6, 311.1], [246.9, 293.7, 349.2], [220.0, 261.6, 311.1]], bar: 3.0, beat: 1.5, pulse: 0.3, harmonics: 0.15, tremolo: 6 },
  electronic: { chords: [[220.0, 329.6, 440.0], [196.0, 293.7, 392.0], [174.6, 261.6, 349.2], [196.0, 293.7, 392.0]], bar: 1.6, beat: 0.2, pulse: 0.8, harmonics: 0.5 }
}

const f4 = (n: number) => (Math.round(n * 10000) / 10000).toString()

/** 音乐信号表达式 M(t)，幅度约 ±amp */
export function musicExpr(style: BgmStyle, amp: number): string {
  const s = STYLE_DEF[style]
  const notes = s.chords[0]!.length
  // ld(0) = 当前和弦序号（每小节换一次）
  const pick = (ni: number) => {
    const fs = s.chords.map(c => c[ni] ?? c[c.length - 1]!)
    return `if(eq(ld(0),0),${f4(fs[0]!)},if(eq(ld(0),1),${f4(fs[1]!)},if(eq(ld(0),2),${f4(fs[2]!)},${f4(fs[3]!)})))`
  }
  const tone = (f: string) => s.harmonics
    ? `(sin(2*PI*${f}*t)+${f4(s.harmonics)}*sin(6*PI*${f}*t))`
    : `sin(2*PI*${f}*t)`
  const sum = Array.from({ length: notes }, (_, i) => tone(pick(i))).join('+')
  const env = `(${f4(1 - s.pulse)}+${f4(s.pulse)}*exp(-7*mod(t,${f4(s.beat)})))`
  const trem = s.tremolo ? `*(0.75+0.25*sin(2*PI*${s.tremolo}*t))` : ''
  // 前 0.5 秒淡入，避免开头爆音
  return `st(0,mod(floor(t/${f4(s.bar)}),4));${f4(amp / notes / (1 + s.harmonics))}*(${sum})*${env}${trem}*min(1,t*2)`
}

/** 人声信号表达式 V(t)：每句台词一段调制音（音高按句轮换），句间静音 */
export function voiceExpr(lines: TranscriptLine[], amp: number, baseFreq = 220): string {
  if (!lines.length) return '0'
  const steps = [1, 1.12, 0.92, 1.25, 1.05]
  const terms = lines.map((l, i) => {
    const a = l.startMs / 1000
    const b = l.endMs / 1000
    const f = baseFreq * steps[i % steps.length]!
    return `between(t,${f4(a)},${f4(b)})*sin(2*PI*${f4(f)}*t)`
  })
  // 4.5Hz 音节起伏 + 句首句尾 60ms 渐变
  return `${f4(amp)}*(0.55+0.45*sin(2*PI*4.5*t))*(${terms.join('+')})`
}

// ------------------------------------------------------------------ 底层渲染（写到指定路径，不入库）

async function backgroundInput(o: { width: number; height: number; durationSec?: number; colors?: [string, string]; backgroundImage?: string; key: string; fps: number }) {
  const [c0, c1] = o.colors ?? paletteFor(o.key)
  if (o.backgroundImage) {
    const p = resolveMediaPath(o.backgroundImage) ?? o.backgroundImage
    return {
      args: ['-loop', '1', '-framerate', String(o.fps), ...(o.durationSec ? ['-t', ffTime(o.durationSec)] : []), '-i', p],
      prep: `scale=${o.width}:${o.height}:force_original_aspect_ratio=increase,crop=${o.width}:${o.height},setsar=1,format=yuv420p`
    }
  }
  const src = `gradients=${filterArgs({ s: `${o.width}x${o.height}`, r: o.fps, c0, c1, n: 2, x0: 0, y0: 0, x1: o.width, y1: o.height, speed: 0.012, seed: hashNum(o.key) % 100000, ...(o.durationSec ? { d: ffTime(o.durationSec) } : {}) })}`
  return { args: ['-f', 'lavfi', '-i', src], prep: 'format=yuv420p' }
}

function drawtext(opts: Record<string, string | number | boolean | null | undefined>): string {
  const font = fontFile()
  return `drawtext=${filterArgs({ fontfile: font ?? undefined, ...opts })}`
}

/** 渲染一个合成视频到 outPath（mp4，H.264 + AAC 立体声），返回台词时间轴 */
export async function renderVideo(outPath: string, o: SynthVideoOptions): Promise<{ transcript: TranscriptLine[] }> {
  const fps = o.fps ?? 25
  const W = o.width
  const H = o.height
  const dur = Math.max(1, o.durationSec)
  const key = `${o.title}|${o.subtitle ?? ''}`
  const transcript = layoutTranscript(o.voiceLines ?? [], dur)
  const bg = await backgroundInput({ width: W, height: H, durationSec: dur, colors: o.colors, backgroundImage: o.backgroundImage, key, fps })
  const short = Math.min(W, H)
  const titleSize = Math.round(short / 13)
  const subSize = Math.round(short / 22)
  const lineSize = Math.round(short / 17)
  const vf: string[] = [bg.prep]
  // 装饰：半透明色块（背景渐变本身会缓慢旋转，画面不是静止的）
  vf.push(`drawbox=${filterArgs({ x: Math.round(W * 0.2), y: Math.round(H * 0.32), w: Math.round(W * 0.6), h: Math.round(H * 0.22), color: 'white@0.12', t: 'fill' })}`)
  vf.push(drawtext({ text: wrapText(o.title, W * 0.86, titleSize), expansion: 'none', fontsize: titleSize, fontcolor: 'white', borderw: 2, bordercolor: 'black@0.5', x: '(w-text_w)/2', y: Math.round(H * 0.08), line_spacing: 6 }))
  if (o.subtitle) vf.push(drawtext({ text: wrapText(o.subtitle, W * 0.86, subSize), expansion: 'none', fontsize: subSize, fontcolor: 'white@0.85', x: '(w-text_w)/2', y: Math.round(H * 0.08 + titleSize * 1.6 * (wrapText(o.title, W * 0.86, titleSize).split('\n').length)), line_spacing: 4 }))
  for (const l of transcript) {
    vf.push(drawtext({
      text: wrapText(l.text, W * 0.84, lineSize), expansion: 'none', fontsize: lineSize, fontcolor: 'white', borderw: 2, bordercolor: 'black',
      box: 1, boxcolor: 'black@0.35', boxborderw: Math.round(lineSize * 0.3), x: '(w-text_w)/2', y: Math.round(H * 0.76), line_spacing: 6,
      enable: `between(t,${f4(l.startMs / 1000)},${f4(l.endMs / 1000)})`
    }))
  }
  if (o.timecode !== false) vf.push(drawtext({ text: '%{pts:hms}', expansion: 'normal', fontsize: Math.round(short / 30), fontcolor: 'white@0.8', x: `w-text_w-${Math.round(short / 30)}`, y: `h-text_h-${Math.round(short / 30)}` }))

  const ampV = 0.32
  const ampM = o.music === false ? 0 : 0.22
  const V = voiceExpr(transcript, ampV, o.voiceFreq ?? 220)
  const M = ampM ? musicExpr(o.musicStyle ?? BGM_STYLES[hashNum(key) % BGM_STYLES.length]!, ampM) : '0'
  // L = V + M，R = V − M；22050Hz 计算后重采样到 44100，降低表达式求值开销
  const exprs = ampM ? `(${V})+(${M})|(${V})-(${M})` : `${V}|${V}`
  const audio = `aevalsrc=${filterArgs({ exprs, s: 22050, d: ffTime(dur), c: 'stereo' })},aresample=44100`

  const args = [
    ...bg.args,
    '-f', 'lavfi', '-i', audio,
    '-filter_complex', `[0:v]${vf.join(',')}[v]`,
    '-map', '[v]', '-map', '1:a',
    '-t', ffTime(dur), '-r', String(fps),
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '27', '-pix_fmt', 'yuv420p', '-g', String(fps * 2),
    '-c:a', 'aac', '-b:a', '128k', '-ar', '44100', '-ac', '2',
    '-movflags', '+faststart', '-y', outPath
  ]
  await runFfmpeg(args, { timeoutMs: Math.max(120_000, dur * 10_000), logLevel: 'error' })
  return { transcript }
}

/** 渲染一张 PNG */
export async function renderImage(outPath: string, o: SynthImageOptions): Promise<void> {
  const W = o.width
  const H = o.height
  const key = `${o.title}|${o.subtitle ?? ''}`
  const bg = await backgroundInput({ width: W, height: H, colors: o.colors, key, fps: 1 })
  const short = Math.min(W, H)
  const titleSize = Math.round(short / 11)
  const subSize = Math.round(short / 20)
  const title = wrapText(o.title, W * 0.86, titleSize)
  const vf = [
    bg.prep,
    `drawbox=${filterArgs({ x: Math.round(W * 0.12), y: Math.round(H * 0.3), w: Math.round(W * 0.76), h: Math.round(H * 0.3), color: 'white@0.15', t: 'fill' })}`,
    drawtext({ text: title, expansion: 'none', fontsize: titleSize, fontcolor: 'white', borderw: 2, bordercolor: 'black@0.45', x: '(w-text_w)/2', y: '(h-text_h)/2', line_spacing: 8 })
  ]
  if (o.subtitle) vf.push(drawtext({ text: wrapText(o.subtitle, W * 0.86, subSize), expansion: 'none', fontsize: subSize, fontcolor: 'white@0.9', x: '(w-text_w)/2', y: Math.round(H * 0.82) }))
  await runFfmpeg([...bg.args, '-filter_complex', `[0:v]${vf.join(',')},format=rgb24[v]`, '-map', '[v]', '-frames:v', '1', '-y', outPath], { timeoutMs: 60_000, logLevel: 'error' })
}

/** 渲染一段 BGM（立体声，两声道相同） */
export async function renderAudio(outPath: string, o: SynthAudioOptions): Promise<void> {
  const dur = Math.max(1, o.durationSec)
  const M = musicExpr(o.style, 0.5)
  const fadeOut = Math.min(2, dur / 4)
  const src = `aevalsrc=${filterArgs({ exprs: `${M}|${M}`, s: 22050, d: ffTime(dur), c: 'stereo' })},aresample=44100,afade=${filterArgs({ t: 'out', st: ffTime(dur - fadeOut), d: ffTime(fadeOut) })}`
  const codec = (o.format ?? 'mp3') === 'mp3' ? ['-c:a', 'libmp3lame', '-b:a', '160k'] : ['-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart']
  await runFfmpeg(['-f', 'lavfi', '-i', src, '-t', ffTime(dur), ...codec, '-ar', '44100', '-ac', '2', '-y', outPath], { timeoutMs: Math.max(60_000, dur * 5_000), logLevel: 'error' })
}

/** 抽一帧存成 jpg（默认第 1 秒；视频不足 1.2 秒时取第 0 秒） */
export async function renderCover(videoPath: string, outPath: string, atSec = 1, durationMs?: number | null): Promise<void> {
  const at = durationMs !== undefined && durationMs !== null && durationMs < 1200 ? 0 : atSec
  await runFfmpeg(['-ss', ffTime(at), '-i', videoPath, '-frames:v', '1', '-q:v', '3', '-update', '1', '-y', outPath], { timeoutMs: 60_000, logLevel: 'error' })
}

// ------------------------------------------------------------------ 高层：渲染并入库（MediaFile）

/** 生成视频并写 MediaFile（meta.transcript = 台词时间轴，meta.synth = 合成参数） */
export async function synthVideo(o: SynthVideoOptions, save: SynthSaveOptions = {}): Promise<MediaFileDto> {
  return withTempDir('synth', async dir => {
    const out = path.join(dir, 'out.mp4')
    const { transcript } = await renderVideo(out, o)
    return saveFile(out, {
      ...save, ext: 'mp4', move: true, source: save.source ?? 'generated',
      meta: { ...(save.meta ?? {}), transcript, synth: { title: o.title, width: o.width, height: o.height, durationSec: o.durationSec, separable: o.music !== false } }
    })
  })
}

/** 生成 PNG 并写 MediaFile */
export async function synthImage(o: SynthImageOptions, save: SynthSaveOptions = {}): Promise<MediaFileDto> {
  return withTempDir('synth', async dir => {
    const out = path.join(dir, 'out.png')
    await renderImage(out, o)
    return saveFile(out, { ...save, ext: 'png', move: true, source: save.source ?? 'generated', meta: { ...(save.meta ?? {}), synth: { title: o.title } } })
  })
}

/** 生成 BGM 并写 MediaFile（meta.style = 风格） */
export async function synthAudio(o: SynthAudioOptions, save: SynthSaveOptions = {}): Promise<MediaFileDto> {
  const ext = o.format ?? 'mp3'
  return withTempDir('synth', async dir => {
    const out = path.join(dir, `out.${ext}`)
    await renderAudio(out, o)
    return saveFile(out, { ...save, ext, move: true, source: save.source ?? 'generated', meta: { ...(save.meta ?? {}), style: o.style } })
  })
}

/**
 * 取视频第 1 秒的帧存成 jpg 并写 MediaFile（source=cover）。
 * videoPath 可以是本地路径、/media/ 地址或 http(s) 地址。
 */
export async function extractCover(videoPath: string, save: SynthSaveOptions = {}, atSec = 1): Promise<MediaFileDto> {
  const src = resolveMediaPath(videoPath) ?? videoPath
  return withTempDir('cover', async dir => {
    const out = path.join(dir, 'cover.jpg')
    try {
      await renderCover(src, out, atSec)
    } catch {
      await renderCover(src, out, 0)
    }
    return saveFile(out, { ...save, ext: 'jpg', move: true, source: save.source ?? 'cover' })
  })
}
