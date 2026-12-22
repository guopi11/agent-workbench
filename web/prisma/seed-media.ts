/**
 * 种子数据：真实媒体（为轻加工、AI 视频二期准备调试素材）。
 *
 * - createSeedMedia(prisma)：带缓存的合成器（seed.ts 一开始就创建，个人资产 / 人物资产 / 示例画布也用它）
 * - seedMedia(prisma, ctx)：来源剧正片（DramaEpisode）、已投放素材视频（Material.videoUrl）、BGM 库、前贴库示例
 *
 * 缓存：合成参数 + SYNTH_VERSION 的哈希 → MEDIA_SEED_CACHE_DIR/<hash>.<ext>（附 <hash>.json：探测结果、md5、台词）。
 * 入库时把缓存文件硬链接（失败则复制）到 MEDIA_DIR/seed/<hash>.<ext>，再写 MediaFile。改了合成逻辑要让缓存失效时，调大 SYNTH_VERSION。
 */
import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import type { PrismaClient } from '../server/generated/prisma/client'
import { ffmpegPath, probe, type ProbeResult } from '../server/utils/ffmpeg'
import { keyToPath, linkIntoMedia, md5File, probeAndRecord, seedCacheDir, setMediaDb } from '../server/utils/media'
import { renderAudio, renderCover, renderImage, renderVideo, type SynthAudioOptions, type SynthImageOptions, type SynthVideoOptions, type TranscriptLine } from '../server/utils/media-synth'
import type { SeedContext, SeedMediaApi, SeedMediaSaveOptions, SeededMedia } from './seed-context'
import { EPISODE_SCRIPTS, HOOK_LINES, MATERIAL_VIDEO_TOP, MATERIAL_VIDEO_TOP_DEFAULT, PERSONAL_BGMS, PREROLL_SAMPLES, SYSTEM_BGMS } from './seed-data'

const SYNTH_VERSION = 1

type Spec =
  | { kind: 'video'; opts: SynthVideoOptions }
  | { kind: 'image'; opts: SynthImageOptions }
  | { kind: 'audio'; opts: SynthAudioOptions }
  | { kind: 'cover'; videoHash: string }

interface Sidecar { probe: Partial<ProbeResult>; md5: string; transcript?: TranscriptLine[] }

const extOf = (s: Spec) => (s.kind === 'video' ? 'mp4' : s.kind === 'image' ? 'png' : s.kind === 'cover' ? 'jpg' : s.opts.format ?? 'mp3')
const hashOf = (s: Spec) => createHash('sha1').update(JSON.stringify({ v: SYNTH_VERSION, s })).digest('hex').slice(0, 24)

function limiter(n: number) {
  let active = 0
  const queue: Array<() => void> = []
  return async <T>(fn: () => Promise<T>): Promise<T> => {
    if (active >= n) await new Promise<void>(r => queue.push(r))
    active++
    try { return await fn() } finally {
      active--
      queue.shift()?.()
    }
  }
}

async function ffmpegAvailable(): Promise<boolean> {
  try {
    await promisify(execFile)(ffmpegPath(), ['-hide_banner', '-version'], { windowsHide: true, timeout: 15_000 })
    return true
  } catch {
    return false
  }
}

const svg = (id: string, label: string, kind: 'image' | 'video') => `/mock-media/${id}.svg?kind=${kind}&label=${encodeURIComponent(label.slice(0, 20))}`

/** 创建带缓存的种子媒体合成器 */
export async function createSeedMedia(prisma: PrismaClient): Promise<SeedMediaApi> {
  setMediaDb(prisma)
  const ready = await ffmpegAvailable()
  if (!ready) console.warn(`  [seed-media] 找不到 FFmpeg（${ffmpegPath()}），图片 / 视频改用 SVG 占位图，正片、素材视频、BGM、前贴库示例不生成。设置 FFMPEG_PATH 后重新 seed。`)
  const cacheDir = seedCacheDir()
  mkdirSync(cacheDir, { recursive: true })
  const limit = limiter(Number(process.env.SEED_MEDIA_CONCURRENCY) || Math.max(1, Math.min(4, Math.floor(os.cpus().length / 2))))
  const inflight = new Map<string, Promise<{ file: string; side: Sidecar }>>()
  let synthesized = 0
  let reused = 0

  /** 确保缓存文件存在，返回缓存路径与 sidecar */
  function ensure(spec: Spec): Promise<{ file: string; side: Sidecar }> {
    const hash = hashOf(spec)
    const ext = extOf(spec)
    const file = path.join(cacheDir, `${hash}.${ext}`)
    const sideFile = path.join(cacheDir, `${hash}.json`)
    const hit = inflight.get(hash)
    if (hit) return hit
    const p = (async () => {
      if (existsSync(file) && existsSync(sideFile)) {
        reused++
        return { file, side: JSON.parse(readFileSync(sideFile, 'utf8')) as Sidecar }
      }
      return limit(async () => {
        const tmp = path.join(cacheDir, `${hash}.tmp.${ext}`)
        let transcript: TranscriptLine[] | undefined
        if (spec.kind === 'video') transcript = (await renderVideo(tmp, spec.opts)).transcript
        else if (spec.kind === 'image') await renderImage(tmp, spec.opts)
        else if (spec.kind === 'audio') await renderAudio(tmp, spec.opts)
        else {
          const video = path.join(cacheDir, `${spec.videoHash}.mp4`)
          await renderCover(video, tmp, 1)
        }
        const info = await probe(tmp)
        const side: Sidecar = { probe: info, md5: await md5File(tmp), transcript }
        renameSync(tmp, file)
        writeFileSync(sideFile, JSON.stringify(side))
        synthesized++
        return { file, side }
      })
    })()
    inflight.set(hash, p)
    return p
  }

  async function record(spec: Spec, save: SeedMediaSaveOptions = {}) {
    const { file, side } = await ensure(spec)
    const hash = hashOf(spec)
    const ext = extOf(spec)
    const key = `seed/${hash}.${ext}`
    await linkIntoMedia(file, key)
    const dto = await probeAndRecord(keyToPath(key)!, {
      ext, source: 'seed', ownerId: save.ownerId ?? null, originalName: save.originalName ?? null, probed: side.probe, md5: side.md5,
      meta: { ...(save.meta ?? {}), ...(side.transcript ? { transcript: side.transcript } : {}), ...(spec.kind === 'audio' ? { style: spec.opts.style } : {}) }
    })
    return { dto, side, hash }
  }

  const toSeeded = (dto: Awaited<ReturnType<typeof record>>['dto'], coverUrl: string | null, transcript?: TranscriptLine[]): SeededMedia => ({
    id: dto.id, url: dto.url, coverUrl, durationMs: dto.durationMs, width: dto.width, height: dto.height, sizeBytes: dto.sizeBytes, md5: dto.md5, transcript
  })

  return {
    ready,
    async video(opts, save) {
      if (!ready) { const u = svg(createHash('md5').update(opts.title).digest('hex').slice(0, 10), opts.title, 'video'); return { id: '', url: u, coverUrl: u, durationMs: opts.durationSec * 1000, width: opts.width, height: opts.height, sizeBytes: 0, md5: '' } }
      const spec: Spec = { kind: 'video', opts }
      const v = await record(spec, save)
      const c = await record({ kind: 'cover', videoHash: v.hash }, { ownerId: save?.ownerId, meta: { videoId: v.dto.id } })
      return toSeeded(v.dto, c.dto.url, v.side.transcript)
    },
    async image(opts, save) {
      if (!ready) { const u = svg(createHash('md5').update(opts.title).digest('hex').slice(0, 10), opts.title, 'image'); return { id: '', url: u, coverUrl: u, durationMs: null, width: opts.width, height: opts.height, sizeBytes: 0, md5: '' } }
      const r = await record({ kind: 'image', opts }, save)
      return toSeeded(r.dto, r.dto.url)
    },
    async audio(opts, save) {
      if (!ready) throw new Error('FFmpeg 不可用，无法生成 BGM')
      const r = await record({ kind: 'audio', opts }, save)
      return toSeeded(r.dto, null)
    },
    stats: () => ({ synthesized, reused })
  }
}

/** 清理缓存里的半成品（上次 seed 中断留下的 .tmp） */
export function cleanSeedCacheTemp() {
  const dir = seedCacheDir()
  if (!existsSync(dir)) return
  for (const f of readdirSync(dir)) if (f.includes('.tmp.')) rmSync(path.join(dir, f), { force: true })
}

// ------------------------------------------------------------------ 媒体相关的种子数据

export async function seedMedia(prisma: PrismaClient, ctx: SeedContext) {
  if (!ctx.media.ready) return
  const { media, dramaIds } = ctx

  // ---------------- 1. 来源剧正片
  const dramas = await prisma.drama.findMany({ where: { code: { in: Object.keys(EPISODE_SCRIPTS) } } })
  const episodeJobs: Array<Promise<unknown>> = []
  for (const d of dramas) {
    const script = EPISODE_SCRIPTS[d.code]!
    await prisma.drama.update({ where: { id: d.id }, data: { hookEpisode: script.hookEpisode } })
    script.episodes.forEach((lines, i) => {
      const ep = i + 1
      episodeJobs.push((async () => {
        const v = await media.video({
          width: 540, height: 960, durationSec: script.durations[i]!, title: `${d.name}`, subtitle: `${d.nameEn ?? ''} · EP${String(ep).padStart(2, '0')}`,
          voiceLines: lines, musicStyle: script.music, voiceFreq: d.code === '860282' ? 230 : 200
        }, { originalName: `${d.code}-EP${String(ep).padStart(2, '0')}.mp4`, meta: { dramaCode: d.code, episodeNum: ep } })
        await prisma.dramaEpisode.create({ data: { dramaId: d.id, episodeNum: ep, videoUrl: v.url, durationMs: v.durationMs ?? script.durations[i]! * 1000, coverUrl: v.coverUrl, width: v.width, height: v.height, mediaFileId: v.id } })
      })())
    })
  }

  // ---------------- 2. 已投放素材视频：每部剧消耗最高的前若干条
  const spendRows = await prisma.materialDailyReport.groupBy({ by: ['materialId'], _sum: { spend: true } })
  const spendOf = new Map(spendRows.map(r => [r.materialId, Number(r._sum.spend ?? 0)]))
  const materials = await prisma.material.findMany({ include: { drama: true }, orderBy: { id: 'asc' } })
  const byDrama = new Map<number, typeof materials>()
  for (const m of materials) {
    if (!spendOf.get(m.id)) continue
    const list = byDrama.get(m.dramaId) ?? []
    list.push(m)
    byDrama.set(m.dramaId, list)
  }
  const materialJobs: Array<Promise<unknown>> = []
  for (const list of byDrama.values()) {
    list.sort((a, b) => (spendOf.get(b.id) ?? 0) - (spendOf.get(a.id) ?? 0))
    const top = MATERIAL_VIDEO_TOP[list[0]!.drama.code] ?? MATERIAL_VIDEO_TOP_DEFAULT
    for (const m of list.slice(0, top)) {
      const hook = m.name.split('-')[1] ?? '冲突开场'
      const durationSec = 15 + ((m.id * 7) % 16)
      materialJobs.push((async () => {
        const v = await media.video({ width: 540, height: 960, durationSec, title: m.name, subtitle: `${m.drama.name} · ${m.code}`, voiceLines: HOOK_LINES[hook] ?? HOOK_LINES['冲突开场']!, musicStyle: m.id % 2 ? 'tense' : 'upbeat' }, { ownerId: m.designerId, originalName: `${m.code}.mp4`, meta: { materialCode: m.code } })
        await prisma.material.update({ where: { id: m.id }, data: { videoUrl: v.url, mediaFileId: v.id, coverUrl: v.coverUrl, durationSec: Math.round((v.durationMs ?? durationSec * 1000) / 1000), durationMs: v.durationMs, width: v.width, height: v.height, sizeBytes: BigInt(v.sizeBytes), fileMd5: v.md5 } })
      })())
    }
  }

  // ---------------- 3. BGM 库：系统 8 首（admin，isSystem），designer 个人 2 首
  const bgmJobs = [
    ...SYSTEM_BGMS.map(b => ({ ...b, userId: ctx.adminId, userName: '系统', isSystem: true })),
    ...PERSONAL_BGMS.map(b => ({ ...b, userId: ctx.designerId, userName: ctx.users.get('designer')!.nickname, isSystem: false }))
  ].map(async b => {
    const a = await media.audio({ durationSec: b.durationSec, style: b.style, format: 'mp3' }, { ownerId: b.userId, originalName: `${b.name}.mp3` })
    return { b, a }
  })

  await Promise.all([...episodeJobs, ...materialJobs])
  const bgms = await Promise.all(bgmJobs)
  const bgmRecordIds: number[] = []
  for (const { b, a } of bgms) {
    const file = await prisma.bgmFile.create({ data: { fileHash: a.md5, fileUrl: a.url, fileKey: a.url.replace(/^\/media\//, ''), mediaFileId: a.id, fileSize: BigInt(a.sizeBytes), durationMs: a.durationMs, format: 'mp3', originalName: `${b.name}.mp3`, fingerprintStatus: 0 } })
    const rec = await prisma.bgmPersonalRecord.create({ data: { userId: b.userId, userName: b.userName, bgmFileId: file.id, name: b.name, category: b.category, isSystem: b.isSystem, aiName: `${b.category}_通用_${b.style}_${b.durationSec}s_v1`, aiNameStatus: 1 } })
    bgmRecordIds.push(rec.id)
  }
  // designer 收藏两首系统 BGM
  for (const recordId of bgmRecordIds.slice(1, 3)) await prisma.bgmFavorite.create({ data: { userId: ctx.designerId, recordId } })

  // ---------------- 4. 前贴库示例（真实视频；第一条带一组 AI 视频）
  const today = new Date()
  const ymd = `${today.getFullYear()}${String(today.getMonth() + 1).padStart(2, '0')}${String(today.getDate()).padStart(2, '0')}`
  const designer = ctx.users.get('designer')!
  for (const [i, p] of PREROLL_SAMPLES.entries()) {
    const v = await media.video({ width: 540, height: 960, durationSec: p.durationSec, title: p.prerollName, subtitle: 'Pre-roll', voiceLines: p.lines, musicStyle: i % 2 ? 'suspense' : 'romantic' }, { ownerId: ctx.designerId, originalName: `${p.prerollName}.mp4` })
    const tagIds: number[] = []
    for (const t of p.tags) tagIds.push((await prisma.patchTag.upsert({ where: { tagName: t }, create: { tagName: t, createdById: ctx.designerId }, update: {} })).id)
    const preroll = await prisma.materialPreroll.create({
      data: {
        patchCode: `patch_${ymd}_${String(i + 1).padStart(3, '0')}`, prerollName: p.prerollName, patchCopy: p.patchCopy, usageLevel: p.usageLevel, usageNotice: p.usageNotice ?? null,
        patchContentType: p.patchContentType, patchStartMs: 0, patchEndMs: v.durationMs, productLine: p.productLine, prerollType: p.productLine ? 2 : 1, languageCode: p.languageCode,
        dramaId: dramaIds.get(p.dramaCode) ?? null, videoUrl: v.url, mediaFileId: v.id || null, coverUrl: v.coverUrl, videoDuration: (v.durationMs ?? 0) / 1000, videoSize: BigInt(v.sizeBytes), fileMd5: v.md5,
        uploadBy: designer.nickname, uploadById: ctx.designerId, tags: { create: tagIds.map(tagId => ({ tagId })) }
      }
    })
    if (i === 0) {
      const group = await prisma.materialPrerollAiVideoGroup.create({ data: { prerollId: preroll.id, groupName: `${designer.nickname}-AI 视频第一批`, aiPrompt: '婚礼现场，新娘掀开头纱，新郎惊讶后微笑，暖金色灯光，竖屏电影感', uploadBy: designer.nickname, uploadById: ctx.designerId } })
      for (let k = 0; k < 2; k++) {
        const a = await media.video({ width: 720, height: 1280, durationSec: 5, title: `AI 视频 ${k + 1}`, subtitle: p.prerollName, voiceLines: [p.lines[k] ?? p.lines[0]!], musicStyle: 'romantic' }, { ownerId: ctx.designerId })
        await prisma.materialPrerollAiVideo.create({ data: { groupId: group.id, prerollId: preroll.id, videoUrl: a.url, mediaFileId: a.id, firstFrameUrl: a.coverUrl, videoDuration: (a.durationMs ?? 0) / 1000, videoSize: BigInt(a.sizeBytes), fileMd5: a.md5, sort: k } })
      }
    }
  }
  const s = media.stats()
  const episodes = await prisma.dramaEpisode.count()
  const mats = await prisma.material.count({ where: { videoUrl: { not: null } } })
  console.log(`  正片 ${episodes} 集，素材视频 ${mats} 条，BGM ${bgms.length} 首，前贴 ${PREROLL_SAMPLES.length} 条；媒体新合成 ${s.synthesized} 个、复用缓存 ${s.reused} 个`)
}
