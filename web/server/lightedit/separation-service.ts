/**
 * 人声分离：创建任务（确定性 taskId，天然去重）、查询、后台 worker。
 *
 * SEPARATION_PROVIDER=mock（默认）：
 *  - 人声 = 中置 (L+R)/2，带通 150~4000Hz，单声道；
 *  - BGM  = 两侧 (L-R)/2，立体声；单声道源没有两侧信息，结果接近静音。
 *  种子媒体的音频按「人声在中置、音乐反相」合成，所以分离效果很好。留给 demucs / UVR 的位置是 separate() 里的 provider 分支。
 * 产物保存为 m4a（aac），并计算 0.04 秒一个点的 RMS 波形（16kHz 单声道，sqrt(mean(x²))，4 位小数，范围 0~1）。
 */
import { spawn } from 'node:child_process'
import path from 'node:path'
import { z } from 'zod'
import type { SeparationTask } from '../generated/prisma/client'
import type { SessionUser } from '../utils/auth'
import { SEPARATION_LIMITS, type SeparationStatus, type SeparationTaskResp } from '../../shared/lightedit'
import { fail } from './http'
import { isAcceptableUrl, remoteInputArgs, resolveSource, type MediaSourceRef } from './media-src'
import { md5 } from './util'

const LEASE_MS = 5 * 60_000
const MAX_RETRY = 2
const CONCURRENCY = 2
let running = 0

export const separationCreateSchema = z.object({
  inputUrl: z.string().trim().min(1, '请提供音视频地址').max(2048),
  fileType: z.enum(['video', 'audio'], { message: 'fileType 只能是 video 或 audio' }),
  startTime: z.number().min(0).max(24 * 3600).optional(),
  endTime: z.number().min(0).max(24 * 3600).optional()
}).refine(b => b.startTime === undefined || b.endTime === undefined || b.endTime > b.startTime, { message: '结束时间必须大于起点' })
export type SeparationCreateInput = z.infer<typeof separationCreateSchema>

export function separationTaskId(inputUrl: string, startTime?: number, endTime?: number): string {
  return `sep_${md5(`${inputUrl}|${startTime ?? ''}|${endTime ?? ''}`).slice(0, 16)}`
}

function respOf(t: SeparationTask): SeparationTaskResp {
  return {
    taskId: t.taskId,
    inputUrl: t.inputUrl,
    fileType: t.fileType,
    status: t.status as SeparationStatus,
    vocalsUrl: t.status === 'completed' ? t.vocalsUrl : null,
    bgmUrl: t.status === 'completed' ? t.bgmUrl : null,
    vocalsWaveform: t.status === 'completed' ? (t.vocalsWaveform as number[] | null) : null,
    bgmWaveform: t.status === 'completed' ? (t.bgmWaveform as number[] | null) : null,
    error: t.status === 'failed' ? t.error : null,
    createTime: t.createdAt.toISOString(),
    updateTime: t.updatedAt.toISOString()
  }
}

export async function createSeparation(user: SessionUser, body: SeparationCreateInput): Promise<SeparationTaskResp> {
  if (!isAcceptableUrl(body.inputUrl) || !resolveSource(body.inputUrl)) return fail(400, '音视频地址无效或文件不存在')
  const taskId = separationTaskId(body.inputUrl, body.startTime, body.endTime)
  const existing = await prisma.separationTask.findUnique({ where: { taskId } })
  if (existing) {
    // 已存在且没失败：直接返回；失败的重置重跑
    if (existing.status !== 'failed') return respOf(existing)
    const reset = await prisma.separationTask.update({ where: { taskId }, data: { status: 'pending', error: null, retryCount: 0, leaseUntil: null, creatorId: user.id } })
    return respOf(reset)
  }
  try {
    const created = await prisma.separationTask.create({
      data: { taskId, creatorId: user.id, inputUrl: body.inputUrl, fileType: body.fileType, startTime: body.startTime ?? null, endTime: body.endTime ?? null, status: 'pending' }
    })
    return respOf(created)
  } catch (e) {
    if ((e as { code?: string }).code !== 'P2002') throw e
    return respOf(await prisma.separationTask.findUniqueOrThrow({ where: { taskId } }))
  }
}

export async function getSeparation(user: SessionUser, taskId: string): Promise<SeparationTaskResp> {
  const t = await prisma.separationTask.findUnique({ where: { taskId } })
  // 确定性 taskId 允许不同用户命中同一任务；结果只含他自己提交过的地址对应的产物，所以只拦截没有提交者的情况
  if (!t) return fail(404, '人声分离任务不存在')
  const isAdmin = user.role === 'admin' || user.permissions.includes('*')
  if (t.creatorId !== user.id && !isAdmin) return fail(404, '人声分离任务不存在')
  return respOf(t)
}

// ------------------------------------------------------------------ 处理

function inputArgs(src: MediaSourceRef, t: SeparationTask): string[] {
  const trim = t.startTime !== null ? ['-ss', String(t.startTime), ...(t.endTime !== null ? ['-t', String(t.endTime - t.startTime)] : [])] : (t.endTime !== null ? ['-t', String(t.endTime)] : [])
  return [...remoteInputArgs(src), ...trim, '-i', src.path]
}

/** 16kHz 单声道解码，每 0.04 秒一个 RMS 点（4 位小数） */
export function rmsWaveform(file: string): Promise<number[]> {
  const rate = 16000
  const win = Math.round(rate * SEPARATION_LIMITS.waveformIntervalSec)
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath(), ['-hide_banner', '-nostdin', '-loglevel', 'error', '-i', file, '-vn', '-ac', '1', '-ar', String(rate), '-f', 's16le', 'pipe:1'], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    const out: number[] = []
    let carry: Buffer = Buffer.alloc(0)
    let sum = 0
    let n = 0
    let stderr = ''
    child.stderr.on('data', (d: Buffer) => { stderr = (stderr + d.toString()).slice(-800) })
    child.stdout.on('data', (chunk: Buffer) => {
      const buf = carry.length ? Buffer.concat([carry, chunk]) : chunk
      const usable = buf.length - (buf.length % 2)
      for (let i = 0; i < usable; i += 2) {
        const v = buf.readInt16LE(i) / 32768
        sum += v * v
        if (++n === win) { out.push(Math.round(Math.sqrt(sum / n) * 10000) / 10000); sum = 0; n = 0 }
      }
      carry = buf.subarray(usable)
    })
    child.on('error', e => reject(e))
    child.on('close', code => {
      if (code !== 0) return reject(new Error(`波形计算失败：${stderr.trim() || `退出码 ${code}`}`))
      if (n > 0) out.push(Math.round(Math.sqrt(sum / n) * 10000) / 10000)
      resolve(out)
    })
  })
}

const VOCALS_AF = 'pan=mono|c0=0.5*c0+0.5*c1,highpass=f=150,lowpass=f=4000'
// 两侧 = (L-R)/2，左右声道都输出同一个信号（同相）。不能写成 c1 = (R-L)/2：那是反相立体声，下游一混成单声道就抵消成静音
const BGM_AF = 'pan=stereo|c0=0.5*c0-0.5*c1|c1=0.5*c0-0.5*c1'

async function separate(t: SeparationTask, dir: string): Promise<{ vocals: string; bgm: string }> {
  const provider = process.env.SEPARATION_PROVIDER || 'mock'
  if (provider !== 'mock') throw new Error(`SEPARATION_PROVIDER=${provider} 尚未接入，请改用 mock`)
  const src = resolveSource(t.inputUrl)
  if (!src) throw new Error('音视频地址无法读取')
  const vocals = path.join(dir, 'vocals.m4a')
  const bgm = path.join(dir, 'bgm.m4a')
  const common = ['-y', ...inputArgs(src, t), '-vn']
  const timeoutMs = 10 * 60_000
  await runFfmpeg([...common, '-af', VOCALS_AF, '-c:a', 'aac', '-b:a', '128k', vocals], { timeoutMs, logLevel: 'error' })
  await runFfmpeg([...common, '-af', BGM_AF, '-c:a', 'aac', '-b:a', '160k', bgm], { timeoutMs, logLevel: 'error' })
  return { vocals, bgm }
}

async function runTask(id: number) {
  const t = await prisma.separationTask.findUnique({ where: { id } })
  if (!t || t.status !== 'processing') return
  try {
    if (t.retryCount > MAX_RETRY) throw new Error('分离超时（多次重试仍未完成）')
    const done = await withTempDir(`le-sep-${id}`, async dir => {
      const files = await separate(t, dir)
      const [vw, bw] = await Promise.all([rmsWaveform(files.vocals), rmsWaveform(files.bgm)])
      const base = t.taskId
      const v = await saveFile(files.vocals, { source: 'separation', ownerId: t.creatorId, move: true, originalName: `${base}_vocals.m4a`, meta: { separationTaskId: t.taskId, track: 'vocals' } })
      const b = await saveFile(files.bgm, { source: 'separation', ownerId: t.creatorId, move: true, originalName: `${base}_bgm.m4a`, meta: { separationTaskId: t.taskId, track: 'bgm' } })
      return { v, b, vw, bw }
    })
    await prisma.separationTask.updateMany({
      where: { id, status: 'processing' },
      data: {
        status: 'completed', vocalsUrl: done.v.url, bgmUrl: done.b.url, vocalsMediaId: done.v.id, bgmMediaId: done.b.id,
        vocalsWaveform: done.vw, bgmWaveform: done.bw, error: null, leaseUntil: null
      }
    })
  } catch (e) {
    const msg = ((e as Error).message || '分离失败').split('\n').slice(0, 3).join(' ').slice(0, 500)
    await prisma.separationTask.updateMany({ where: { id, status: 'processing' }, data: { status: 'failed', error: msg, leaseUntil: null } })
  }
}

/** 每 2 秒调用：领取 pending 或租约过期的 processing 任务 */
export async function tickSeparationWorker() {
  if (running >= CONCURRENCY) return
  const now = new Date()
  const rows = await prisma.$queryRawUnsafe<Array<{ id: number }>>(
    `UPDATE "SeparationTask"
        SET status = 'processing', "leaseUntil" = $2, "updatedAt" = $1,
            "retryCount" = CASE WHEN status = 'pending' THEN "retryCount" ELSE "retryCount" + 1 END
      WHERE id IN (
        SELECT id FROM "SeparationTask"
         WHERE status = 'pending' OR (status = 'processing' AND ("leaseUntil" IS NULL OR "leaseUntil" < $1))
         ORDER BY id LIMIT $3 FOR UPDATE SKIP LOCKED)
      RETURNING id`,
    now, new Date(now.getTime() + LEASE_MS), CONCURRENCY - running)
  for (const r of rows) {
    running++
    void runTask(r.id).catch(e => console.error('[separation-worker] 处理失败', r.id, e)).finally(() => { running-- })
  }
}
