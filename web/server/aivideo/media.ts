/**
 * AI 视频 mock 产物的媒体辅助（只用一期的 ffmpeg.ts / media.ts / media-synth.ts，不改共享文件）：
 * - 分镜图：按 storyboardLayout() 尺寸画 contact sheet，每格写镜号、景别 / 运镜 / 时长和画面内容（PNG）
 * - 解说分片：本地输入视频按 [start, end] 截取并烧录解说字幕；外部地址退回 synthVideo
 * - 字幕擦除：对输入视频底部字幕区做 boxblur 覆盖，尺寸与时长与输入一致
 * - Seedance 音色试听：aevalsrc 生成的 WAV
 */
import path from 'node:path'
import { readFile } from 'node:fs/promises'
import { storyboardLayout, type Shot } from '#shared/aivideo'
import { filterArgs, fontFile, ffTime, probe, runFfmpeg } from '../utils/ffmpeg'
import { saveBuffer, saveFile, withTempDir, type MediaFileDto } from '../utils/media'
import { renderCover, wrapText, type TranscriptLine } from '../utils/media-synth'

const f3 = (n: number) => (Math.round(n * 1000) / 1000).toString()

function drawtext(opts: Record<string, string | number | boolean | null | undefined>) {
  return `drawtext=${filterArgs({ fontfile: fontFile() ?? undefined, expansion: 'none', ...opts })}`
}

/** 渲染分镜 contact sheet（PNG）：尺寸 = imageSize，第二行少一格时居中 */
export async function synthStoryboardSheet(shots: Shot[], opts: { candidateIndex: number; ownerId: number; meta?: Record<string, unknown> }): Promise<MediaFileDto> {
  const l = storyboardLayout(shots.length)
  const W = l.firstRowCount * l.panelWidth
  const H = l.rows * l.panelHeight
  const pw = l.panelWidth
  const ph = l.panelHeight
  const pad = Math.round(pw * 0.04)
  const tone = ['#f5f5f0', '#eef2f7', '#f7f1ea', '#eef5ee'][opts.candidateIndex % 4]!
  const vf: string[] = []
  shots.forEach((s, i) => {
    const row = l.rows === 1 || i < l.firstRowCount ? 0 : 1
    const pos = row === 0 ? i : i - l.firstRowCount
    const offset = row === 1 ? Math.round(((l.firstRowCount - l.secondRowCount) * pw) / 2) : 0
    const x = offset + pos * pw + pad
    const y = row * ph + pad
    const w = pw - pad * 2
    const h = ph - pad * 2
    vf.push(`drawbox=${filterArgs({ x, y, w, h, color: 'white', t: 'fill' })}`)
    vf.push(`drawbox=${filterArgs({ x, y, w, h, color: '#333333', t: 3 })}`)
    const big = Math.round(pw / 9)
    const mid = Math.round(pw / 20)
    const small = Math.round(pw / 24)
    vf.push(drawtext({ text: `镜 ${s.shotNo}`, fontsize: big, fontcolor: '#222222', x: x + pad, y: y + pad }))
    vf.push(drawtext({ text: wrapText(`${s.shotSize} · ${s.cameraMovement} · ${s.durationSeconds}s`, w - pad * 2, mid), fontsize: mid, fontcolor: '#555555', x: x + pad, y: y + pad + big * 1.4, line_spacing: 4 }))
    // 画面内容：最多约 14 行
    const content = wrapText(s.visualContent, w - pad * 2, small).split('\n').slice(0, 14).join('\n')
    vf.push(drawtext({ text: content, fontsize: small, fontcolor: '#111111', x: x + pad, y: y + pad + big * 1.4 + mid * 3, line_spacing: Math.round(small * 0.35) }))
    if (s.dialogueNarration && s.dialogueNarration !== '（无）') {
      vf.push(drawtext({ text: wrapText(`台词：${s.dialogueNarration}`, w - pad * 2, small).split('\n').slice(0, 4).join('\n'), fontsize: small, fontcolor: '#8a5a00', x: x + pad, y: y + h - pad - small * 6, line_spacing: 4 }))
    }
  })
  vf.push(drawtext({ text: `候选 ${opts.candidateIndex + 1}（模拟分镜）`, fontsize: Math.round(pw / 26), fontcolor: '#999999', x: `w-text_w-${pad}`, y: `h-text_h-${Math.round(pad / 3)}` }))
  return withTempDir('aivideo-sb', async dir => {
    const out = path.join(dir, 'sheet.png')
    await runFfmpeg(['-f', 'lavfi', '-i', `color=${filterArgs({ c: tone, s: `${W}x${H}`, d: 1 })}`, '-vf', vf.join(','), '-frames:v', '1', '-y', out], { timeoutMs: 120_000, logLevel: 'error' })
    return saveFile(out, { ext: 'png', move: true, ownerId: opts.ownerId, source: 'aivideo', meta: { ...(opts.meta ?? {}), storyboard: { shots: shots.length, imageSize: l.imageSize } } })
  })
}

/** 字幕滤镜：每句按时间出现（底部 76%，白字黑边） */
function captionFilters(lines: TranscriptLine[], W: number, H: number): string[] {
  const size = Math.round(Math.min(W, H) / 17)
  return lines.map(l => drawtext({
    text: wrapText(l.text, W * 0.84, size), fontsize: size, fontcolor: 'white', borderw: 2, bordercolor: 'black', box: 1, boxcolor: 'black@0.4', boxborderw: Math.round(size * 0.3),
    x: '(w-text_w)/2', y: Math.round(H * 0.8), line_spacing: 6, enable: `between(t,${f3(l.startMs / 1000)},${f3(l.endMs / 1000)})`
  }))
}

/**
 * 从本地视频截取 [startSec, startSec + durationSec] 并烧录解说字幕（保留原音轨，没有音轨时补静音）。
 * 输出 H.264 + AAC mp4，尺寸与输入一致（偶数化）。
 */
export async function cutWithCaptions(inputPath: string, opts: { startSec: number; durationSec: number; lines: TranscriptLine[]; ownerId: number; meta?: Record<string, unknown> }): Promise<MediaFileDto> {
  const info = await probe(inputPath)
  const W = (info.width ?? 720) - ((info.width ?? 720) % 2)
  const H = (info.height ?? 1280) - ((info.height ?? 1280) % 2)
  const vf = [`scale=${W}:${H}`, 'setsar=1', ...captionFilters(opts.lines, W, H)].join(',')
  return withTempDir('aivideo-cut', async dir => {
    const out = path.join(dir, 'seg.mp4')
    const args = ['-ss', ffTime(opts.startSec), '-t', ffTime(opts.durationSec), '-i', inputPath]
    if (!info.hasAudio) args.push('-f', 'lavfi', '-t', ffTime(opts.durationSec), '-i', 'anullsrc=r=44100:cl=stereo')
    args.push('-vf', vf, '-map', '0:v:0', '-map', info.hasAudio ? '0:a:0' : '1:a:0', '-t', ffTime(opts.durationSec),
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-ac', '2', '-movflags', '+faststart', '-y', out)
    await runFfmpeg(args, { timeoutMs: Math.max(120_000, opts.durationSec * 8000), logLevel: 'error' })
    return saveFile(out, { ext: 'mp4', move: true, ownerId: opts.ownerId, source: 'aivideo', meta: { ...(opts.meta ?? {}), transcript: opts.lines } })
  })
}

/**
 * 字幕擦除 mock：底部字幕区（高度 70%~92%）boxblur 覆盖，其余画面与音轨不变。
 * 输出尺寸、时长与输入一致。
 */
export async function eraseSubtitleBand(inputPath: string, opts: { ownerId: number; meta?: Record<string, unknown> }): Promise<MediaFileDto> {
  const info = await probe(inputPath)
  const W = (info.width ?? 720) - ((info.width ?? 720) % 2)
  const H = (info.height ?? 1280) - ((info.height ?? 1280) % 2)
  const bandY = Math.round(H * 0.7 / 2) * 2
  const bandH = Math.round(H * 0.22 / 2) * 2
  const fc = `[0:v]scale=${W}:${H},setsar=1,split=2[base][band];[band]crop=${W}:${bandH}:0:${bandY},boxblur=${filterArgs({ luma_radius: 24, luma_power: 3, chroma_radius: 12, chroma_power: 2 })}[blur];[base][blur]overlay=0:${bandY}[v]`
  return withTempDir('aivideo-erase', async dir => {
    const out = path.join(dir, 'erased.mp4')
    const args = ['-i', inputPath, '-filter_complex', fc, '-map', '[v]']
    if (info.hasAudio) args.push('-map', '0:a:0', '-c:a', 'aac', '-b:a', '128k')
    args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '24', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-y', out)
    const durMs = info.durationMs ?? 60_000
    await runFfmpeg(args, { timeoutMs: Math.max(120_000, durMs * 8), totalDurationMs: durMs, logLevel: 'error' })
    return saveFile(out, { ext: 'mp4', move: true, ownerId: opts.ownerId, source: 'aivideo', meta: opts.meta })
  })
}

/** 多个参数一致的分片按顺序拼接（concat demuxer，-c copy；失败时重新编码） */
export async function concatVideos(paths: string[], opts: { ownerId: number; meta?: Record<string, unknown> }): Promise<MediaFileDto> {
  return withTempDir('aivideo-concat', async dir => {
    const list = path.join(dir, 'list.txt')
    const { writeFile } = await import('node:fs/promises')
    await writeFile(list, paths.map(p => `file '${p.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n'), 'utf8')
    const out = path.join(dir, 'final.mp4')
    try {
      await runFfmpeg(['-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', '-movflags', '+faststart', '-y', out], { timeoutMs: 600_000, logLevel: 'error' })
    } catch {
      await runFfmpeg(['-f', 'concat', '-safe', '0', '-i', list, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart', '-y', out], { timeoutMs: 1_200_000, logLevel: 'error' })
    }
    return saveFile(out, { ext: 'mp4', move: true, ownerId: opts.ownerId, source: 'aivideo', meta: opts.meta })
  })
}

/** 从本地视频抽一帧到临时目录，fn 用完即删（Seedance / 腾讯 mock 用作背景图） */
export async function withFrame<T>(videoPath: string, atSec: number, fn: (jpg: string) => Promise<T>): Promise<T> {
  return withTempDir('aivideo-frame', async dir => {
    const jpg = path.join(dir, 'frame.jpg')
    await renderCover(videoPath, jpg, atSec)
    return fn(jpg)
  })
}

/** 保存文本类资产（SRT / JSON / TXT） */
export function saveTextAsset(text: string, ext: 'srt' | 'json' | 'txt', ownerId: number, meta?: Record<string, unknown>) {
  return saveBuffer(Buffer.from(text, 'utf8'), { ext, ownerId, source: 'aivideo', probe: false, meta })
}

// ------------------------------------------------------------------ SRT / 解说 JSON（原 StructuredNarrationArtifactValidator）

const srtTime = (ms: number) => {
  const h = Math.floor(ms / 3600_000); const m = Math.floor((ms % 3600_000) / 60_000); const s = Math.floor((ms % 60_000) / 1000); const r = ms % 1000
  const p = (n: number, w = 2) => String(n).padStart(w, '0')
  return `${p(h)}:${p(m)}:${p(s)},${p(r, 3)}`
}

export function buildSrt(lines: TranscriptLine[]): string {
  return lines.map((l, i) => `${i + 1}\n${srtTime(l.startMs)} --> ${srtTime(l.endMs)}\n${l.text}\n`).join('\n')
}

export function buildNarrationJson(lines: TranscriptLine[], extra: Record<string, unknown> = {}): string {
  return JSON.stringify({ ...extra, narration: lines.map(l => ({ start_s: l.startMs / 1000, end_s: l.endMs / 1000, text: l.text })) }, null, 2)
}

/** SRT：cue 序号从 1 连续、时间格式 HH:MM:SS,mmm --> …、start < end 且不倒序、文本非空 */
export function validateSrt(text: string): string | null {
  const blocks = text.replace(/\r\n/g, '\n').trim().split(/\n{2,}/)
  let last = -1
  for (const [i, b] of blocks.entries()) {
    const ls = b.split('\n')
    if (ls[0]?.trim() !== String(i + 1)) return `SRT 第 ${i + 1} 条序号不连续`
    const m = /^(\d{2}):(\d{2}):(\d{2}),(\d{3}) --> (\d{2}):(\d{2}):(\d{2}),(\d{3})$/.exec(ls[1]?.trim() ?? '')
    if (!m) return `SRT 第 ${i + 1} 条时间格式不正确`
    const t = (o: number) => ((Number(m[o]) * 60 + Number(m[o + 1])) * 60 + Number(m[o + 2])) * 1000 + Number(m[o + 3])
    const a = t(1); const z = t(5)
    if (!(a < z) || a < last) return `SRT 第 ${i + 1} 条时间不合法`
    last = a
    if (!ls.slice(2).join('').trim()) return `SRT 第 ${i + 1} 条文本为空`
  }
  return null
}

/** 解说 JSON：根为对象、narration 非空数组，每项 start|start_s、end|end_s、text 合法且递增 */
export function validateNarrationJson(text: string): string | null {
  let j: unknown
  try { j = JSON.parse(text) } catch { return '解说 JSON 无法解析' }
  if (!j || typeof j !== 'object' || Array.isArray(j)) return '解说 JSON 根必须是对象'
  const arr = (j as { narration?: unknown }).narration
  if (!Array.isArray(arr) || !arr.length) return 'narration 必须是非空数组'
  let last = -1
  for (const [i, it] of arr.entries()) {
    const o = it as Record<string, unknown>
    const s = Number(o.start ?? o.start_s); const e = Number(o.end ?? o.end_s)
    if (!Number.isFinite(s) || !Number.isFinite(e) || s >= e || s < last) return `narration[${i}] 时间不合法`
    if (typeof o.text !== 'string' || !o.text.trim()) return `narration[${i}].text 为空`
    last = s
  }
  return null
}

// ------------------------------------------------------------------ 音色试听

const VOICE_TONES: Record<string, [number, number]> = {
  john_van_stan: [165, 4.5], phil_benson: [120, 3.2], cori_samuel: [260, 5.5], celine_major: [210, 4], maria_kasper: [230, 3.4], helen_taylor: [290, 6.5]
}
const previewCache = new Map<string, Buffer>()

/** 生成 2.4 秒试听 WAV（每个音色基频、音节节奏不同） */
export async function voicePreviewWav(voiceId: string): Promise<Buffer> {
  const hit = previewCache.get(voiceId)
  if (hit) return hit
  const [f, rate] = VOICE_TONES[voiceId] ?? [200, 4.5]
  const expr = `0.35*(0.55+0.45*sin(2*PI*${rate}*t))*sin(2*PI*${f}*t+2*sin(2*PI*3*t))*min(1,t*8)*min(1,(2.4-t)*8)`
  const buf = await withTempDir('aivideo-voice', async dir => {
    const out = path.join(dir, 'v.wav')
    await runFfmpeg(['-f', 'lavfi', '-i', `aevalsrc=${filterArgs({ exprs: expr, s: 22050, d: '2.4' })}`, '-ac', '1', '-c:a', 'pcm_s16le', '-y', out], { timeoutMs: 30_000, logLevel: 'error' })
    return readFile(out)
  })
  previewCache.set(voiceId, buf)
  return buf
}
