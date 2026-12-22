/**
 * 字幕识别：提交（1~20 个片段，总时长 ≤ 5 分钟）、查询、后台识别 worker。
 *
 * 识别 provider 由 ASR_PROVIDER 选择，目前只有 mock（默认）：
 *  - 本站媒体读 MediaFile.meta.transcript（台词时间轴），按 SUB-05 规则截取：台词落在片段内的时长必须严格大于其总时长的一半才保留，并截到片段边界，时间换算为相对片段起点；
 *  - 没有 transcript 的按 2.5 秒一句生成「[mock] 第N句」占位句；
 *  - 没有音轨 → empty。
 * 留给 whisper 的位置是 recognizeItem() 里的 provider 分支。结果按 md5(去 query 的地址|startMs|endMs|语言) 在 Redis 缓存 24 小时。
 * 状态：pending → asr → success / empty / failed；对外 pending / extracting / asr 统一显示 processing。
 */
import { z } from 'zod'
import type { SessionUser } from '../utils/auth'
import type { TranscriptLine } from '../utils/media-synth'
import {
  SUBTITLE_LIMITS, SUBTITLE_MESSAGES,
  type SubtitleItemResult, type SubtitleItemStatus, type SubtitleSentence, type SubtitleTaskResp
} from '../../shared/lightedit'
import { fail } from './http'
import { isAcceptableUrl, probeSource, resolveSource } from './media-src'
import { envInt, md5, newSubtitleTaskNo, stripQuery } from './util'

const LEASE_MS = 3 * 60_000
const BATCH = 4
const MAX_RETRY = 2
const PLACEHOLDER_STEP_MS = 2500
export const subtitleCacheKey = (k: string) => `agent:lightedit:subtitle:cache:${k}`

export const subtitleSubmitSchema = z.object({
  shortPlayCode: z.string().trim().max(64).optional(),
  language: z.string().trim().max(16).optional(),
  bizType: z.string().trim().max(32).optional(),
  bizId: z.string().trim().max(64).optional(),
  items: z.array(z.object({
    key: z.string().trim().min(1, '片段标识不能为空').max(64, '片段标识过长'),
    videoUrl: z.string().trim().min(1, '片段视频地址不能为空').max(2048),
    startMs: z.number().int().min(0, '片段起点不能为负'),
    endMs: z.number().int().max(24 * 3600_000)
  })).min(1, '请至少提交一个识别片段').max(SUBTITLE_LIMITS.maxItems, `单次最多识别 ${SUBTITLE_LIMITS.maxItems} 个片段`)
})
export type SubtitleSubmitInput = z.infer<typeof subtitleSubmitSchema>

type Terminal = 'success' | 'empty' | 'failed'
const TERMINAL: readonly string[] = ['success', 'empty', 'failed']
interface Cached { status: 'success' | 'empty'; sentences: SubtitleSentence[] }

function publicStatus(s: string): SubtitleItemStatus {
  return TERMINAL.includes(s) ? (s as Terminal) : 'processing'
}

async function respOf(taskId: number): Promise<SubtitleTaskResp> {
  const task = await prisma.subtitleTask.findUniqueOrThrow({ where: { id: taskId }, include: { items: { orderBy: { seq: 'asc' } } } })
  const items: SubtitleItemResult[] = task.items.map(i => ({
    key: i.itemKey,
    status: publicStatus(i.status),
    sentences: i.status === 'success' ? ((i.sentences ?? []) as unknown as SubtitleSentence[]) : [],
    errorMessage: i.status === 'failed' ? (i.errorMessage ?? '识别失败') : null
  }))
  return { taskNo: task.taskNo, status: task.status === 'done' ? 'done' : 'processing', items }
}

export async function submitSubtitle(user: SessionUser, body: SubtitleSubmitInput): Promise<SubtitleTaskResp> {
  const keys = new Set<string>()
  let total = 0
  for (const it of body.items) {
    if (keys.has(it.key)) return fail(400, `片段标识重复：${it.key}`)
    keys.add(it.key)
    if (!(it.endMs > it.startMs)) return fail(400, `片段 ${it.key} 的结束时间必须大于起点`)
    if (!isAcceptableUrl(it.videoUrl) || !resolveSource(it.videoUrl)) return fail(400, `片段 ${it.key} 的视频地址无效或文件不存在`)
    total += it.endMs - it.startMs
  }
  if (total > SUBTITLE_LIMITS.maxTotalMs) return fail(400, SUBTITLE_MESSAGES.totalTooLong)

  let language = body.language || null
  if (!language && body.shortPlayCode) {
    language = (await prisma.drama.findUnique({ where: { code: body.shortPlayCode }, select: { language: true } }))?.language ?? null
  }

  const redis = useRedis()
  const prepared = await Promise.all(body.items.map(async (it, seq) => {
    const cacheKey = md5(`${stripQuery(it.videoUrl)}|${it.startMs}|${it.endMs}|${language ?? ''}`)
    const raw = await redis.get(subtitleCacheKey(cacheKey)).catch(() => null)
    let hit: Cached | null = null
    if (raw) { try { hit = JSON.parse(raw) as Cached } catch { hit = null } }
    return { it, seq, cacheKey, hit }
  }))
  const allHit = prepared.every(p => p.hit)

  const task = await prisma.subtitleTask.create({
    data: {
      taskNo: newSubtitleTaskNo(),
      bizType: body.bizType ?? null,
      bizId: body.bizId ?? null,
      shortPlayCode: body.shortPlayCode ?? null,
      creatorId: user.id,
      language,
      itemCount: body.items.length,
      status: allHit ? 'done' : 'processing',
      finishTime: allHit ? new Date() : null,
      items: {
        create: prepared.map(p => ({
          itemKey: p.it.key, seq: p.seq, videoUrl: p.it.videoUrl, startMs: p.it.startMs, endMs: p.it.endMs, cacheKey: p.cacheKey,
          status: p.hit ? p.hit.status : 'pending',
          sentences: p.hit ? (p.hit.sentences as unknown as object) : undefined
        }))
      }
    }
  })
  return respOf(task.id)
}

export async function getSubtitleTask(user: SessionUser, taskNo: string): Promise<SubtitleTaskResp> {
  const task = await prisma.subtitleTask.findUnique({ where: { taskNo }, select: { id: true, creatorId: true } })
  if (!task || task.creatorId !== user.id) return fail(404, SUBTITLE_MESSAGES.taskNotFound)
  return respOf(task.id)
}

// ------------------------------------------------------------------ 识别

/** SUB-05：台词落在 [startMs, endMs] 内的时长必须严格大于其总时长的一半才保留，并截到边界；时间相对片段起点 */
export function cutTranscript(lines: TranscriptLine[], startMs: number, endMs: number): SubtitleSentence[] {
  const out: SubtitleSentence[] = []
  for (const l of lines) {
    const dur = l.endMs - l.startMs
    if (dur <= 0 || !l.text?.trim()) continue
    const overlap = Math.min(l.endMs, endMs) - Math.max(l.startMs, startMs)
    if (overlap * 2 <= dur) continue
    out.push({ startMs: Math.max(l.startMs, startMs) - startMs, endMs: Math.min(l.endMs, endMs) - startMs, text: l.text.trim() })
  }
  return out.sort((a, b) => a.startMs - b.startMs)
}

function placeholderSentences(lenMs: number): SubtitleSentence[] {
  const out: SubtitleSentence[] = []
  for (let t = 0, n = 1; t < lenMs; t += PLACEHOLDER_STEP_MS, n++) {
    out.push({ startMs: t, endMs: Math.min(lenMs, t + PLACEHOLDER_STEP_MS - 300), text: `[mock] 第${n}句` })
  }
  return out.filter(s => s.endMs > s.startMs)
}

async function recognizeItem(item: { videoUrl: string; startMs: number; endMs: number }): Promise<Cached> {
  const provider = process.env.ASR_PROVIDER || 'mock'
  if (provider !== 'mock') throw new Error(`ASR_PROVIDER=${provider} 尚未接入，请改用 mock`)
  const src = resolveSource(item.videoUrl)
  if (!src) throw new Error('视频地址无法读取')
  const info = await probeSource(src)
  if (!info.hasAudio) return { status: 'empty', sentences: [] }
  const media = src.kind === 'local' ? await findMedia(item.videoUrl) : null
  const transcript = media?.meta?.transcript as TranscriptLine[] | undefined
  const sentences = Array.isArray(transcript) && transcript.length
    ? cutTranscript(transcript, item.startMs, item.endMs)
    : placeholderSentences(item.endMs - item.startMs)
  return sentences.length ? { status: 'success', sentences } : { status: 'empty', sentences: [] }
}

async function markTaskDone(taskId: number) {
  const open = await prisma.subtitleItem.count({ where: { taskId, status: { notIn: [...TERMINAL] } } })
  if (open === 0) await prisma.subtitleTask.updateMany({ where: { id: taskId, status: 'processing' }, data: { status: 'done', finishTime: new Date() } })
}

async function runItem(id: number) {
  const item = await prisma.subtitleItem.findUnique({ where: { id } })
  if (!item || item.status !== 'asr') return
  try {
    if (item.retryCount > MAX_RETRY) throw new Error('识别超时（多次重试仍未完成）')
    const res = await recognizeItem(item)
    await prisma.subtitleItem.updateMany({
      where: { id, status: 'asr' },
      data: { status: res.status, sentences: res.sentences as unknown as object, leaseUntil: null, errorMessage: null }
    })
    if (item.cacheKey) await useRedis().set(subtitleCacheKey(item.cacheKey), JSON.stringify(res), 'EX', SUBTITLE_LIMITS.cacheTtlSec).catch(() => {})
  } catch (e) {
    const msg = ((e as Error).message || '识别失败').split('\n')[0]!.slice(0, 250)
    await prisma.subtitleItem.updateMany({ where: { id, status: 'asr' }, data: { status: 'failed', errorMessage: msg, leaseUntil: null } })
  }
  await markTaskDone(item.taskId)
}

/** 每 2 秒调用：领取 pending（等够 mock 延迟）或租约过期的条目并识别 */
export async function tickSubtitleWorker() {
  const now = new Date()
  const delayMs = envInt('SUBTITLE_MOCK_DELAY_MS', 1500, 0, 60_000)
  const rows = await prisma.$queryRawUnsafe<Array<{ id: number }>>(
    `UPDATE "SubtitleItem"
        SET status = 'asr', "leaseUntil" = $2, "updatedAt" = $1,
            "retryCount" = CASE WHEN status = 'pending' THEN "retryCount" ELSE "retryCount" + 1 END
      WHERE id IN (
        SELECT id FROM "SubtitleItem"
         WHERE (status = 'pending' AND "createdAt" <= $3)
            OR (status IN ('extracting', 'asr') AND ("leaseUntil" IS NULL OR "leaseUntil" < $1))
         ORDER BY id LIMIT $4 FOR UPDATE SKIP LOCKED)
      RETURNING id`,
    now, new Date(now.getTime() + LEASE_MS), new Date(now.getTime() - delayMs), BATCH)
  await Promise.all(rows.map(r => runItem(r.id).catch(e => console.error('[subtitle-worker] 处理失败', r.id, e))))
}
