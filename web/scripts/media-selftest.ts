/**
 * 媒体工具自检：FFmpeg 路径与滤镜、合成视频 / 图片 / BGM / 封面、ffprobe、人声与音乐的可分离性。不连数据库。
 *   npx tsx scripts/media-selftest.ts                  # 自检（写临时目录，结束删除）
 *   npx tsx scripts/media-selftest.ts <视频路径> <transcript.json>   # 只对给定视频做分离测量
 * 退出码非 0 表示失败。
 */
import 'dotenv/config'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { ffmpegPath, ffprobePath, fontFile, hasFilter, listXfadeTransitions, measureRmsDb, probe } from '../server/utils/ffmpeg'
import { withTempDir } from '../server/utils/media'
import { renderAudio, renderCover, renderImage, renderVideo, type TranscriptLine } from '../server/utils/media-synth'

let failed = 0
const ok = (name: string, cond: boolean, extra = '') => {
  if (!cond) failed++
  console.log(`${cond ? '✓' : '✗'} ${name}${extra ? `  ${extra}` : ''}`)
}

/** 人声 / 音乐分离测量：在无台词的间隙里，中置路的音乐残留比原混音低多少 dB；台词段里中置路的人声比间隙高多少 dB */
export async function separationReport(video: string, transcript: TranscriptLine[], durationMs: number) {
  const gaps: Array<[number, number]> = []
  let prev = 0
  for (const l of transcript) { if (l.startMs - prev > 400) gaps.push([prev, l.startMs]); prev = l.endMs }
  if (durationMs - prev > 400) gaps.push([prev, durationMs])
  const gap = gaps.filter(([a]) => a >= 500).sort((x, y) => (y[1] - y[0]) - (x[1] - x[0]))[0] ?? gaps[0]
  const line = [...transcript].sort((x, y) => (y.endMs - y.startMs) - (x.endMs - x.startMs))[0]
  if (!gap || !line) throw new Error('台词时间轴里找不到间隙或台词段')
  const g = { startSec: gap[0] / 1000 + 0.1, durationSec: Math.max(0.2, (gap[1] - gap[0]) / 1000 - 0.2) }
  const v = { startSec: line.startMs / 1000 + 0.1, durationSec: Math.max(0.2, (line.endMs - line.startMs) / 1000 - 0.2) }
  const MID = 'mono|c0=0.5*c0+0.5*c1'
  const SIDE = 'mono|c0=0.5*c0-0.5*c1'
  const mixGap = await measureRmsDb(video, { ...g, pan: 'mono|c0=c0' })
  const midGap = await measureRmsDb(video, { ...g, pan: MID })
  const sideGap = await measureRmsDb(video, { ...g, pan: SIDE })
  const midLine = await measureRmsDb(video, { ...v, pan: MID })
  const sideLine = await measureRmsDb(video, { ...v, pan: SIDE })
  return {
    gapWindow: [g.startSec, g.startSec + g.durationSec], lineWindow: [v.startSec, v.startSec + v.durationSec],
    mixGap, midGap, sideGap, midLine, sideLine,
    /** 间隙（只有音乐）里：原混音 − 中置路，越大说明中置路里音乐越少 */
    musicSuppressionInMidDb: mixGap - midGap,
    /** 中置路：台词段 − 间隙，说明人声在中置路 */
    voiceOverMusicInMidDb: midLine - midGap
  }
}

async function main() {
  const [videoArg, transcriptArg] = process.argv.slice(2)
  if (videoArg && transcriptArg) {
    const transcript = JSON.parse(readFileSync(transcriptArg, 'utf8')) as TranscriptLine[]
    const info = await probe(videoArg)
    console.log(JSON.stringify({ probe: info, separation: await separationReport(videoArg, transcript, info.durationMs ?? 0) }, null, 2))
    return
  }
  console.log('ffmpeg :', ffmpegPath())
  console.log('ffprobe:', ffprobePath())
  console.log('font   :', fontFile())
  for (const f of ['drawtext', 'xfade', 'gblur', 'alimiter', 'loudnorm', 'gradients', 'aevalsrc', 'amix', 'afade', 'colorchannelmixer']) ok(`滤镜 ${f}`, await hasFilter(f))
  const xf = await listXfadeTransitions()
  ok('xfade 转场列表', xf.length >= 30, `${xf.length} 种：${xf.slice(0, 8).join(', ')}…`)

  await withTempDir('selftest', async dir => {
    const video = path.join(dir, 'v.mp4')
    const t0 = Date.now()
    const { transcript } = await renderVideo(video, {
      width: 540, height: 960, durationSec: 12, title: '自检：替身新娘 EP01', subtitle: "Self-test: it's 50% [ok], a;b",
      voiceLines: ['她替姐姐嫁进豪门：所有人都在看', "He said: 'Don't go.'", '婚礼当天，真相大白', '100% 的反转，\\ 斜杠也要显示'],
      musicStyle: 'romantic'
    })
    const ms = Date.now() - t0
    const vi = await probe(video)
    ok('合成视频', vi.hasVideo && vi.hasAudio && vi.width === 540 && vi.height === 960, `${ms}ms ${vi.width}x${vi.height} ${vi.durationMs}ms ${vi.videoCodec}/${vi.audioCodec} ch=${vi.audioChannels}`)
    ok('视频时长 12 秒', Math.abs((vi.durationMs ?? 0) - 12000) < 150)
    ok('立体声', vi.audioChannels === 2)
    const sep = await separationReport(video, transcript, vi.durationMs ?? 12000)
    ok('中置路音乐能量比原混音低 20dB 以上', sep.musicSuppressionInMidDb > 20, `${sep.musicSuppressionInMidDb.toFixed(1)} dB（混音 ${sep.mixGap.toFixed(1)} / 中置 ${sep.midGap.toFixed(1)}）`)
    ok('中置路台词段明显高于间隙', sep.voiceOverMusicInMidDb > 20, `${sep.voiceOverMusicInMidDb.toFixed(1)} dB`)
    ok('两侧路有音乐', Number.isFinite(sep.sideGap) && sep.sideGap > -40, `${sep.sideGap.toFixed(1)} dBFS`)

    const img = path.join(dir, 'i.png')
    await renderImage(img, { width: 720, height: 1280, title: '图片自检：婚礼现场', subtitle: 'PNG: 50% ok' })
    const ii = await probe(img)
    ok('合成图片', ii.width === 720 && ii.height === 1280 && ii.durationMs === null, `${ii.width}x${ii.height} ${ii.videoCodec}`)

    const mp3 = path.join(dir, 'a.mp3')
    await renderAudio(mp3, { durationSec: 8, style: 'upbeat' })
    const ai = await probe(mp3)
    ok('合成 BGM', ai.hasAudio && !ai.hasVideo && Math.abs((ai.durationMs ?? 0) - 8000) < 200, `${ai.durationMs}ms ${ai.audioCodec}`)

    const jpg = path.join(dir, 'c.jpg')
    await renderCover(video, jpg)
    const ci = await probe(jpg)
    ok('抽帧封面', ci.width === 540 && ci.height === 960, `${ci.videoCodec}`)
  })
  console.log(failed ? `失败 ${failed} 项` : '全部通过')
  process.exit(failed ? 1 : 0)
}

main().catch(e => { console.error(e); process.exit(1) })
