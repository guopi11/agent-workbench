/**
 * 导出渲染 worker（由 server/plugins/lightedit-worker.ts 每 2 秒调用 tickRenderWorker）。
 *
 * - 领取：UPDATE … WHERE id IN (SELECT … FOR UPDATE SKIP LOCKED) RETURNING，status 0（或租约过期的 1）→ 1，attempt+1，写 leaseUntil / workerId（时间由应用传参）
 * - 租约：渲染期间每 15 秒续约；续约失败（任务已被别的 worker 接手或状态被改）立即中止本地渲染
 * - 进度：Redis 每秒最多写一次（agent:lightedit:export:progress:<id>），数据库每 3 秒写一次
 * - 超时：单任务默认 40 分钟（LIGHTEDIT_RENDER_TIMEOUT_MIN），到点杀 ffmpeg 并置 3，不再重试
 * - 失败：可重试的错误回到 0 等待重试，共 3 次（首次 + 重试 2 次）；最终失败置 3，errorMessage 带 stderr 尾部
 * - 并发：LIGHTEDIT_RENDER_CONCURRENCY，默认 1
 * - 所有状态迁移都带 status（和 workerId）条件
 */
import { hostname } from 'node:os'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { extractCover } from '../../utils/media-synth'
import { envInt } from '../util'
import type { StoredExportRequest } from '../export-schema'
import { renderExport, RenderError, RENDER_VERSION } from './pipeline'

export const RENDER_MAX_ATTEMPTS = 3
const LEASE_MS = 2 * 60_000
const HEARTBEAT_MS = 15_000
const DB_PROGRESS_MS = 3_000
const ERROR_MAX = 4000

export const WORKER_ID = `${hostname()}:${process.pid}:${randomBytes(3).toString('hex')}`
export const progressKey = (id: number) => `agent:lightedit:export:progress:${id}`

let running = 0

export function renderTimeoutMs() {
  return envInt('LIGHTEDIT_RENDER_TIMEOUT_MIN', 40, 1, 24 * 60) * 60_000
}

export async function tickRenderWorker() {
  await sweepExhausted()
  const conc = envInt('LIGHTEDIT_RENDER_CONCURRENCY', 1, 1, 16)
  if (running >= conc) return
  const now = new Date()
  const rows = await prisma.$queryRawUnsafe<Array<{ id: number; attempt: number }>>(
    `UPDATE "ExportTask" SET status = 1, "leaseUntil" = $2, "workerId" = $3, attempt = attempt + 1, progress = 0, "renderStage" = 'probe', "renderStartedAt" = $1, "updatedAt" = $1
      WHERE id IN (
        SELECT id FROM "ExportTask"
         WHERE source = 'recreate' AND attempt < $5 AND (status = 0 OR (status = 1 AND ("leaseUntil" IS NULL OR "leaseUntil" < $1)))
         ORDER BY "createdAt", id LIMIT $4 FOR UPDATE SKIP LOCKED)
      RETURNING id, attempt`,
    now, new Date(now.getTime() + LEASE_MS), WORKER_ID, conc - running, RENDER_MAX_ATTEMPTS)
  for (const r of rows) {
    running++
    void runTask(r.id, r.attempt).catch(e => console.error('[lightedit-render] task crashed', r.id, e)).finally(() => { running-- })
  }
}

/** 租约过期且已用完重试次数的任务（worker 反复崩溃）→ 失败 */
async function sweepExhausted() {
  const now = new Date()
  await prisma.exportTask.updateMany({
    where: { status: 1, attempt: { gte: RENDER_MAX_ATTEMPTS }, OR: [{ leaseUntil: null }, { leaseUntil: { lt: now } }] },
    data: { status: 3, renderStage: 'failed', errorMessage: `渲染进程中断（已尝试 ${RENDER_MAX_ATTEMPTS} 次），请重新提交导出`, leaseUntil: null, renderFinishedAt: now }
  })
}

export function renderingCount() {
  return running
}

async function runTask(id: number, attempt: number) {
  const task = await prisma.exportTask.findUnique({ where: { id } })
  if (!task || task.status !== 1 || task.workerId !== WORKER_ID) return
  const started = Date.now()
  const timeoutMs = renderTimeoutMs()
  const deadline = started + timeoutMs
  const ac = new AbortController()
  let abortReason: 'timeout' | 'lost' | null = null
  const timer = setTimeout(() => { abortReason = 'timeout'; ac.abort() }, timeoutMs)
  const redis = useRedis()
  let pct = 0
  let stage = 'probe'
  let lastRedis = 0
  let lastDb = 0
  const owned = { id, status: 1, workerId: WORKER_ID }

  const writeDb = async (force = false) => {
    if (!force && Date.now() - lastDb < DB_PROGRESS_MS) return
    lastDb = Date.now()
    const r = await prisma.exportTask.updateMany({ where: owned, data: { progress: Math.floor(pct), renderStage: stage, leaseUntil: new Date(Date.now() + LEASE_MS) } }).catch(() => null)
    if (r && r.count === 0 && !ac.signal.aborted) { abortReason = 'lost'; ac.abort() }
  }
  const onProgress = (p: { stage: string; pct: number }) => {
    pct = p.pct
    stage = p.stage
    if (Date.now() - lastRedis >= 1000) {
      lastRedis = Date.now()
      redis.multi().hset(progressKey(id), { pct: Math.floor(pct), stage, at: Date.now() }).expire(progressKey(id), 3600).exec().catch(() => {})
    }
    void writeDb()
  }
  const hb = setInterval(() => { void writeDb(true) }, HEARTBEAT_MS)

  try {
    const request = task.request as unknown as StoredExportRequest
    const media = await withTempDir(`le-render-${id}`, async dir => {
      const out = path.join(dir, 'out.mp4')
      const r = await renderExport(request, { workDir: dir, outPath: out, signal: ac.signal, onProgress, deadline })
      stage = 'finalize'
      pct = 96
      await writeDb(true)
      const m = await saveFile(out, { source: 'render', ownerId: task.createById, move: true, originalName: `${task.taskNo}.mp4`, meta: { exportTaskId: id, taskNo: task.taskNo, warnings: r.warnings, renderVersion: RENDER_VERSION } })
      return { m, r }
    })
    const cover = await extractCover(media.m.url, { ownerId: task.createById, meta: { exportTaskId: id, videoId: media.m.id } }).catch(() => null)
    const now = new Date()
    const resultMeta = {
      width: media.m.width, height: media.m.height, durationMs: media.m.durationMs, sizeBytes: media.m.sizeBytes, md5: media.m.md5,
      fps: media.r.fps, bitrateKbps: media.r.bitrateKbps, coverUrl: cover?.url ?? null, warnings: media.r.warnings,
      renderMs: Date.now() - started, timings: media.r.timings, cacheHits: media.r.cacheHits, attempt
    }
    const done = await prisma.exportTask.updateMany({
      where: owned,
      data: {
        status: 2, progress: 100, renderStage: 'done', resultVideoUrl: media.m.url, resultCoverUrl: cover?.url ?? null, resultMediaId: media.m.id,
        resultMeta: resultMeta as never, errorMessage: null, leaseUntil: null, renderFinishedAt: now, completeTime: now
      }
    })
    if (!done.count) console.warn('[lightedit-render] 任务已不归本 worker，结果未写回', id)
  } catch (e) {
    const now = new Date()
    const msg = ((e as Error)?.message ?? String(e)).slice(-ERROR_MAX)
    if (abortReason === 'lost') {
      console.warn('[lightedit-render] 租约丢失，已中止', id)
    } else if (abortReason === 'timeout') {
      await prisma.exportTask.updateMany({ where: owned, data: { status: 3, renderStage: 'failed', errorMessage: `渲染超时（${Math.round(timeoutMs / 60000)} 分钟）已终止`, leaseUntil: null, renderFinishedAt: now } })
    } else {
      const retryable = !(e instanceof RenderError) || e.retryable
      if (retryable && attempt < RENDER_MAX_ATTEMPTS) {
        await prisma.exportTask.updateMany({ where: owned, data: { status: 0, renderStage: 'queued', progress: 0, errorMessage: `第 ${attempt} 次渲染失败，等待重试：${msg}`.slice(0, ERROR_MAX), leaseUntil: null, workerId: null } })
      } else {
        await prisma.exportTask.updateMany({ where: owned, data: { status: 3, renderStage: 'failed', errorMessage: msg, leaseUntil: null, renderFinishedAt: now } })
      }
    }
    console.warn('[lightedit-render] 失败', id, `attempt=${attempt}`, msg.split('\n')[0])
  } finally {
    clearTimeout(timer)
    clearInterval(hb)
    await redis.del(progressKey(id)).catch(() => {})
  }
}
