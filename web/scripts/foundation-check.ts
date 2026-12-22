/**
 * 一期地基验证（dev server 需已启动）：
 *   node scripts/dev-env.mjs s1 ... 之后：npx tsx scripts/foundation-check.ts   （读 BASE_URL、DATABASE_URL、MEDIA_DIR，默认 .env）
 * 覆盖：/media Range 206 / 416 / 304 / 目录穿越；上传 mp4 / png（含未登录、类型白名单）；种子正片与素材视频的 ffprobe 检查；
 *      中置 / 两侧分离导出音频并比较 RMS；mock 生成视频任务得到可播放 mp4。结果打印到标准输出，失败时退出码 1。
 */
import 'dotenv/config'
import { readFile } from 'node:fs/promises'
import http from 'node:http'
import path from 'node:path'
import pg from 'pg'
import { measureRmsDb, probe, runFfmpeg, ffTime } from '../server/utils/ffmpeg'
import { keyToPath, withTempDir } from '../server/utils/media'
import { renderImage, renderVideo, type TranscriptLine } from '../server/utils/media-synth'

const BASE = process.env.BASE_URL ?? 'http://localhost:3000'
let failed = 0
const ok = (name: string, cond: unknown, extra: unknown = '') => {
  if (!cond) failed++
  console.log(`  ${cond ? '✓' : '✗'} ${name}${extra !== '' ? `  ${typeof extra === 'string' ? extra : JSON.stringify(extra)}` : ''}`)
}

async function login(username: string) {
  const r = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password: 'Agent@123' }) })
  if (r.status !== 200) throw new Error(`登录失败 ${r.status}`)
  return r.headers.get('set-cookie')!.split(';')[0]!
}

async function upload(cookie: string | null, file: string, name: string) {
  const fd = new FormData()
  fd.append('file', new Blob([await readFile(file)]), name)
  const r = await fetch(`${BASE}/api/media/upload`, { method: 'POST', headers: cookie ? { Cookie: cookie } : {}, body: fd })
  return { status: r.status, body: await r.json().catch(() => null) as any }
}

async function main() {
  const db = new pg.Client({ connectionString: process.env.DATABASE_URL })
  await db.connect()
  const cookie = await login('designer')

  console.log(`\n[媒体访问 /media] ${BASE}`)
  const ep = (await db.query(`SELECT e."videoUrl", e."durationMs", e."episodeNum", d.code, m.meta, m."sizeBytes" FROM "DramaEpisode" e JOIN "Drama" d ON d.id = e."dramaId" JOIN "MediaFile" m ON m.id = e."mediaFileId" ORDER BY d.code, e."episodeNum" LIMIT 1`)).rows[0]
  ok('种子里有正片', !!ep)
  const url = `${BASE}${ep.videoUrl}`
  const size = Number(ep.sizeBytes)
  const r1 = await fetch(url, { headers: { Range: 'bytes=0-1023' } })
  const b1 = await r1.arrayBuffer()
  ok('Range bytes=0-1023 → 206', r1.status === 206 && b1.byteLength === 1024 && r1.headers.get('content-range') === `bytes 0-1023/${size}`, `${r1.status} ${r1.headers.get('content-range')}`)
  ok('Content-Type video/mp4、Accept-Ranges、缓存头', r1.headers.get('content-type') === 'video/mp4' && r1.headers.get('accept-ranges') === 'bytes' && /max-age/.test(r1.headers.get('cache-control') ?? ''), `${r1.headers.get('content-type')} | ${r1.headers.get('cache-control')}`)
  const r2 = await fetch(url, { headers: { Range: `bytes=${size - 100}-` } })
  ok('Range 开放结尾 → 206 最后 100 字节', r2.status === 206 && (await r2.arrayBuffer()).byteLength === 100)
  const r3 = await fetch(url, { headers: { Range: 'bytes=-50' } })
  ok('Range 后缀 bytes=-50 → 206', r3.status === 206 && (await r3.arrayBuffer()).byteLength === 50)
  const r4 = await fetch(url, { headers: { Range: `bytes=${size + 10}-` } })
  ok('越界 Range → 416', r4.status === 416, r4.headers.get('content-range'))
  const full = await fetch(url)
  ok('完整 GET → 200', full.status === 200 && (await full.arrayBuffer()).byteLength === size)
  const etag = full.headers.get('etag')
  ok('If-None-Match → 304', (await fetch(url, { headers: { 'If-None-Match': etag ?? '' } })).status === 304)
  ok('HEAD → 200 无正文', (await fetch(url, { method: 'HEAD' })).status === 200)
  // 用 node:http 发原始路径（fetch 会把 %2e%2e 规范化掉，测不到服务端）
  const rawGet = (p: string) => new Promise<{ status: number; body: string }>((resolve, reject) => {
    const u = new URL(BASE)
    const req = http.request({ host: u.hostname, port: u.port, path: p, method: 'GET' }, res => {
      let body = ''
      res.setEncoding('utf8')
      res.on('data', c => { body += c })
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body }))
    })
    req.on('error', reject)
    req.end()
  })
  for (const bad of ['/media/..%2F..%2Fpackage.json', '/media/seed/..%2F..%2F..%2Fpackage.json', '/media/%2e%2e/%2e%2e/.env', '/media/../../.env', '/media/..%5C..%5C.env', '/media/C:%5CWindows%5Cwin.ini', '/media/.seed-cache/x.mp4', '/media/seed/not-exist.mp4']) {
    const r = await rawGet(bad)
    ok(`拒绝 ${bad}`, (r.status === 404 || r.status === 400) && !r.body.includes('DATABASE_URL'), r.status)
  }

  console.log('\n[上传 /api/media/upload]')
  await withTempDir('fcheck', async dir => {
    const mp4 = path.join(dir, 'up.mp4')
    const png = path.join(dir, 'up.png')
    await renderVideo(mp4, { width: 540, height: 960, durationSec: 6, title: '上传测试视频', voiceLines: ['上传测试'] })
    await renderImage(png, { width: 720, height: 1280, title: '上传测试图片' })
    const v = await upload(cookie, mp4, '我的视频.mp4')
    ok('上传 mp4', v.status === 200 && v.body.kind === 'video' && v.body.width === 540 && v.body.height === 960 && Math.abs(v.body.durationMs - 6000) < 150 && v.body.md5?.length === 32 && v.body.url.startsWith('/media/'), v.body)
    const vi = v.status === 200 ? await probe(`${BASE}${v.body.url}`) : null
    ok('上传后的 mp4 可经 /media 读取并 ffprobe', vi?.hasVideo && vi?.hasAudio, vi && `${vi.width}x${vi.height} ${vi.durationMs}ms`)
    const i = await upload(cookie, png, '封面.png')
    ok('上传 png', i.status === 200 && i.body.kind === 'image' && i.body.width === 720 && i.body.height === 1280 && i.body.durationMs === null, i.body)
    const keyFile = i.status === 200 ? keyToPath(decodeURIComponent(i.body.url.slice('/media/'.length))) : null
    ok('文件按 yyyy/mm/<uuid>.<ext> 存放', !!keyFile && /\d{4}[\\/]\d{2}[\\/][0-9a-f-]{36}\.png$/.test(keyFile), keyFile)
    ok('未登录上传 → 401', (await upload(null, png, 'a.png')).status === 401)
    ok('不在白名单的扩展名 → 400', (await upload(cookie, png, 'a.exe')).status === 400)
    ok('伪造扩展名（png 改 mp3）→ 400', (await upload(cookie, png, 'fake.mp3')).status === 400)
  })

  console.log('\n[种子媒体 ffprobe]')
  const eps = (await db.query(`SELECT d.code, e."episodeNum", e."videoUrl", e."durationMs" FROM "DramaEpisode" e JOIN "Drama" d ON d.id = e."dramaId" ORDER BY d.code, e."episodeNum"`)).rows
  const expected: Record<string, number[]> = { '860282': [48, 55, 42, 60, 51, 45], '861010': [52, 44, 58, 47, 40, 56] }
  let epOk = 0
  const epDetail: string[] = []
  for (const e of eps) {
    const info = await probe(keyToPath(decodeURIComponent(e.videoUrl.slice(7)))!)
    const exp = expected[e.code]![e.episodeNum - 1]! * 1000
    const good = info.hasAudio && info.audioChannels === 2 && info.width === 540 && info.height === 960 && Math.abs((info.durationMs ?? 0) - exp) < 150 && Math.abs(e.durationMs - (info.durationMs ?? 0)) < 5
    if (good) epOk++
    epDetail.push(`${e.code}#${e.episodeNum}:${info.durationMs}ms/ch${info.audioChannels}`)
  }
  ok(`正片 ${eps.length} 集：立体声、540×960、时长与脚本一致`, eps.length === 12 && epOk === 12, epDetail.join(' '))
  const mats = (await db.query(`SELECT code, "videoUrl", "durationMs" FROM "Material" WHERE "videoUrl" IS NOT NULL ORDER BY code`)).rows
  let matOk = 0
  for (const m of mats) {
    const info = await probe(keyToPath(decodeURIComponent(m.videoUrl.slice(7)))!)
    if (info.hasAudio && info.audioChannels === 2 && (info.durationMs ?? 0) >= 14900 && (info.durationMs ?? 0) <= 30100 && Math.abs(m.durationMs - (info.durationMs ?? 0)) < 5) matOk++
  }
  ok(`已投放素材视频 ${mats.length} 条：立体声、15~30 秒`, mats.length > 0 && mats.length <= 20 && matOk === mats.length, `${matOk}/${mats.length}`)

  console.log('\n[人声 / 音乐可分离：中置 = (L+R)/2，两侧 = (L-R)/2]')
  const transcript = (ep.meta as { transcript: TranscriptLine[] }).transcript
  const src = keyToPath(decodeURIComponent(ep.videoUrl.slice(7)))!
  await withTempDir('sep', async dir => {
    const mid = path.join(dir, 'mid.wav')
    const side = path.join(dir, 'side.wav')
    await runFfmpeg(['-i', src, '-vn', '-af', 'pan=mono|c0=0.5*c0+0.5*c1', '-c:a', 'pcm_s16le', '-y', mid], { logLevel: 'error' })
    await runFfmpeg(['-i', src, '-vn', '-af', 'pan=mono|c0=0.5*c0-0.5*c1', '-c:a', 'pcm_s16le', '-y', side], { logLevel: 'error' })
    // 找一段没有台词的间隙（只有音乐）和最长的一句台词
    const gaps: Array<[number, number]> = []
    let prev = 0
    for (const l of transcript) { if (l.startMs - prev > 400) gaps.push([prev, l.startMs]); prev = l.endMs }
    const gap = gaps.filter(([a]) => a >= 500).sort((x, y) => (y[1] - y[0]) - (x[1] - x[0]))[0]!
    const line = [...transcript].sort((x, y) => (y.endMs - y.startMs) - (x.endMs - x.startMs))[0]!
    const gw = { startSec: gap[0] / 1000 + 0.1, durationSec: (gap[1] - gap[0]) / 1000 - 0.2 }
    const lw = { startSec: line.startMs / 1000 + 0.1, durationSec: (line.endMs - line.startMs) / 1000 - 0.2 }
    const mixGap = await measureRmsDb(src, { ...gw, pan: 'mono|c0=c0' })
    const midGap = await measureRmsDb(mid, gw)
    const sideGap = await measureRmsDb(side, gw)
    const midLine = await measureRmsDb(mid, lw)
    const sideLine = await measureRmsDb(side, lw)
    const mixLine = await measureRmsDb(src, { ...lw, pan: 'mono|c0=c0' })
    console.log(`    正片 ${ep.code} EP${ep.episodeNum}；间隙 ${ffTime(gw.startSec)}s+${ffTime(gw.durationSec)}s，台词「${line.text}」${ffTime(lw.startSec)}s+${ffTime(lw.durationSec)}s`)
    console.log(`    RMS(dBFS)  间隙：原混音 ${mixGap.toFixed(1)} / 中置 ${midGap.toFixed(1)} / 两侧 ${sideGap.toFixed(1)}；台词段：原混音 ${mixLine.toFixed(1)} / 中置 ${midLine.toFixed(1)} / 两侧 ${sideLine.toFixed(1)}`)
    ok('中置路里的音乐比原混音低 20dB 以上', mixGap - midGap > 20, `${(mixGap - midGap).toFixed(1)} dB`)
    ok('两侧路保留音乐（与原混音间隙段相差 < 1dB）', Math.abs(sideGap - mixGap) < 1, `${(sideGap - mixGap).toFixed(1)} dB`)
    ok('中置路台词段比间隙高 20dB 以上（人声在中置）', midLine - midGap > 20, `${(midLine - midGap).toFixed(1)} dB`)
    ok('两侧路台词段与间隙相差 < 3dB（人声不在两侧）', Math.abs(sideLine - sideGap) < 3, `${(sideLine - sideGap).toFixed(1)} dB`)
  })

  console.log('\n[mock 生成视频任务 → mp4]')
  const projects = await (await fetch(`${BASE}/api/recreate/projects`, { headers: { Cookie: cookie } })).json() as Array<{ id: number; name: string }>
  const project = projects.find(p => p.name.includes('替身新娘'))!
  const create = await fetch(`${BASE}/api/recreate/generate/tasks`, {
    method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ projectId: project.id, kind: 'video', model: 'mock-video-v1', prompt: '婚礼现场，新郎牵起新娘的手。宾客震惊，暖金色灯光。镜头缓慢推近', ratio: '9:16', resolution: '720p', count: 1, duration: 5, materialNodeId: 'mat_seed1' })
  })
  const task = await create.json() as { taskId: string }
  ok('提交视频生成', create.status === 200 && !!task.taskId, task)
  let result: any = null
  for (let i = 0; i < 20; i++) {
    await new Promise(r => setTimeout(r, 2000))
    const t = await (await fetch(`${BASE}/api/recreate/generate/tasks/${task.taskId}`, { headers: { Cookie: cookie } })).json() as any
    result = t.results?.[0]
    if (result?.status === 'succeeded' || result?.status === 'failed') break
  }
  ok('生成完成', result?.status === 'succeeded', result?.status)
  ok('结果 url 是 /media/*.mp4，封面是 jpg', /^\/media\/.+\.mp4$/.test(result?.url ?? '') && /\.jpg$/.test(result?.cover ?? ''), `${result?.url} ${result?.cover}`)
  if (result?.url) {
    const info = await probe(`${BASE}${result.url}`)
    ok('mp4 可播放：H.264 + AAC 立体声、720×1280、5 秒', info.videoCodec === 'h264' && info.audioCodec === 'aac' && info.audioChannels === 2 && info.width === 720 && info.height === 1280 && Math.abs((info.durationMs ?? 0) - 5000) < 150, `${info.videoCodec}/${info.audioCodec} ${info.width}x${info.height} ${info.durationMs}ms`)
    const asset = (await db.query(`SELECT url, cover FROM "PersonalAsset" WHERE url = $1`, [result.url])).rows[0]
    ok('个人资产同步为真实媒体', asset?.url === result.url && /\.jpg$/.test(asset?.cover ?? ''))
  }

  await db.end()
  console.log(failed ? `\n失败 ${failed} 项` : '\n全部通过')
  process.exit(failed ? 1 : 0)
}

main().catch(e => { console.error(e); process.exit(1) })
