/**
 * 渲染流水线单独调试（不连库、不起服务）：npx tsx scripts/lightedit-render-try.ts [envName=s1]
 * 从 MEDIA_DIR/seed 里挑 3 段视频 + 1 段 BGM，拼一条带转场 / 文字动画 / 图片 / 模糊 / BGM 的时间线，输出到 .data/lightedit-try.mp4。
 */
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { mkdir } from 'node:fs/promises'

const envName = process.argv[2] ?? 's1'
for (const line of readFileSync(path.resolve(`.env.${envName}`), 'utf8').split(/\r?\n/)) {
  const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line)
  if (m && process.env[m[1]!] === undefined) process.env[m[1]!] = m[2]!
}

async function main() {
  const { probe } = await import('../server/utils/ffmpeg')
  const { mediaDir, withTempDir } = await import('../server/utils/media')
  const { renderExport } = await import('../server/lightedit/render/pipeline')
  const { renderTextPng } = await import('../server/lightedit/dev-assets')
  const seedDir = path.join(mediaDir(), 'seed')
  const files = readdirSync(seedDir)
  const vids: Array<{ url: string; d: number; w: number; h: number }> = []
  for (const f of files.filter(f => f.endsWith('.mp4'))) {
    const p = await probe(path.join(seedDir, f))
    vids.push({ url: `/media/seed/${f}`, d: (p.durationMs ?? 0) / 1000, w: p.width ?? 0, h: p.height ?? 0 })
  }
  const mp3 = files.find(f => f.endsWith('.mp3'))!
  const long = vids.filter(v => v.d >= 40)[0]!
  const mid = vids.filter(v => v.d >= 15 && v.d < 35)[0]!
  const short = vids.filter(v => v.w === 720)[0] ?? vids.filter(v => v.d < 15)[0]!
  console.log({ long, mid, short, mp3 })
  const outDir = path.resolve('.data/lightedit-try')
  await mkdir(outDir, { recursive: true })
  const t1 = path.join(outDir, 't1.png'); await renderTextPng(t1, { text: '第一段文字 fadeIn', width: 600, height: 120, boxColor: '#00C853' })
  const t2 = path.join(outDir, 't2.png'); await renderTextPng(t2, { text: 'slideInLeft / zoomOut', width: 600, height: 120, boxColor: '#2962FF' })
  const t3 = path.join(outDir, 't3.png'); await renderTextPng(t3, { text: 'popIn / wipeOutRight', width: 600, height: 120, boxColor: '#D50000' })
  // 本地 PNG 不在 MEDIA_DIR 里，用 /media 地址不行；这里直接把 PNG 复制到 MEDIA_DIR/try/
  const { copyFile } = await import('node:fs/promises')
  await mkdir(path.join(mediaDir(), 'try'), { recursive: true })
  for (const f of ['t1.png', 't2.png', 't3.png']) await copyFile(path.join(outDir, f), path.join(mediaDir(), 'try', f))
  const L1 = 20; const L2 = Math.min(15, mid.d); const L3 = Math.min(5, short.d)
  const total = L1 + L2 + L3
  const req = {
    recreateProjectId: 1, clientRequestId: 'try', resolution: { width: 1080, height: 1920 },
    segmentRanges: [
      { episodeNum: 1, startTime: 5, endTime: 5 + L1, videoUrl: long.url, volume: 1.2, fadeInDuration: 0.5, transitionType: 'hexagon' as const, transitionDuration: 0.8 },
      { episodeNum: 0, startTime: 0, endTime: L2, videoUrl: mid.url, sourceType: 'placed' as const, transitionType: 'flyingEye' as const, transitionDuration: 0.6 },
      { episodeNum: 0, startTime: 0, endTime: L3, videoUrl: short.url, sourceType: 'project' as const, fadeOutDuration: 1 }
    ],
    pictures: [
      { url: '/media/try/t1.png', xPos: '50%', yPos: '40%', width: '60%', startTime: 1, endTime: 6, animIn: 'fadeIn' as const, animInDuration: 0.5, animOut: 'fadeOut' as const, animOutDuration: 0.5, source: 'text' as const, zIndex: 100 },
      { url: '/media/try/t2.png', xPos: '50%', yPos: '55%', width: '60%', startTime: 8, endTime: 14, animIn: 'slideInLeft' as const, animInDuration: 0.8, animOut: 'zoomOut' as const, animOutDuration: 0.8, source: 'text' as const, zIndex: 101 },
      { url: '/media/try/t3.png', xPos: '50%', yPos: '70%', width: '60%', startTime: 22, endTime: 30, animIn: 'popIn' as const, animInDuration: 0.6, animOut: 'wipeOutRight' as const, animOutDuration: 0.8, source: 'text' as const, zIndex: 102 },
      { url: '/media/try/t1.png', xPos: '80%', yPos: '85%', width: '25%', startTime: 0, endTime: total, opacity: 0.7, source: 'image' as const, zIndex: 1 }
    ],
    bgmList: [
      { audioUrl: `/media/seed/${mp3}`, startTime: 0, duration: 20, volume: 0.5, fadeInDuration: 2, fadeOutDuration: 2, track: 'bgm' as const },
      { audioUrl: `/media/seed/${mp3}`, startTime: 22, duration: 15, audioStartTime: 5, volume: 0.4, fadeInDuration: 1, fadeOutDuration: 3, track: 'bgm' as const }
    ],
    mosaics: [{ x: 10, y: 5, width: 80, height: 12, startTime: 2, endTime: 8, blurStrength: 10 }]
  }
  const out = path.resolve('.data/lightedit-try.mp4')
  const t0 = Date.now()
  const r = await withTempDir('le-try', dir => renderExport(req as never, { workDir: dir, outPath: out, onProgress: p => process.stdout.write(`\r${p.stage} ${p.pct.toFixed(1)}%   `) }))
  console.log(`\n完成 ${((Date.now() - t0) / 1000).toFixed(1)}s`, r)
  const p = await probe(out)
  console.log('ffprobe', { durationMs: p.durationMs, w: p.width, h: p.height, audio: p.hasAudio, expect: total })
}

main().catch(e => { console.error(e); process.exit(1) })
