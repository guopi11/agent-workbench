/**
 * AI 视频资产：本地媒体（MediaFile）登记为 AiVideoAsset、资产 DTO、multipart 单文件上传解析。
 * 新项目没有 COS：上传复用一期的 saveStream（与 POST /api/media/upload 同一套 MediaFile），再登记为 AiVideoAsset。
 */
import Busboy from 'busboy'
import type { H3Event } from 'h3'
import type { Readable } from 'node:stream'
import type { Asset, AssetRole, MediaType } from '#shared/aivideo'
import type { AiVideoAsset as AssetRow } from '../generated/prisma/client'
import type { MediaFileDto } from '../utils/media'
import { bad } from './common'

export function toAsset(row: AssetRow): Asset {
  return {
    assetId: String(row.id), url: row.url, mediaType: (row.mediaType === 'VIDEO' ? 'VIDEO' : 'IMAGE') as MediaType, format: row.format,
    sizeBytes: Number(row.sizeBytes ?? 0), durationMs: row.mediaType === 'VIDEO' ? row.durationMs ?? null : null, width: row.width ?? 0, height: row.height ?? 0
  }
}

const mediaTypeOfKind = (kind: string) => (kind === 'video' ? 'VIDEO' : kind === 'image' ? 'IMAGE' : kind === 'audio' ? 'AUDIO' : 'TEXT')

/** 把一个 MediaFile 登记为 AI 视频资产 */
export async function registerAsset(m: MediaFileDto, opts: { userId: number; role: AssetRole; direction: 'INPUT' | 'OUTPUT'; taskId?: number | null; itemId?: number | null; sourceAssetId?: number | null }) {
  return prisma.aiVideoAsset.create({
    data: {
      userId: opts.userId, taskId: opts.taskId ?? null, itemId: opts.itemId ?? null, direction: opts.direction, assetRole: opts.role,
      storageType: 'LOCAL', url: m.url, mediaFileId: m.id, mediaType: mediaTypeOfKind(m.kind), format: m.ext.slice(0, 16),
      sizeBytes: BigInt(m.sizeBytes), durationMs: m.durationMs, width: m.width, height: m.height, sourceAssetId: opts.sourceAssetId ?? null
    }
  })
}

/** 本人的已验证资产 */
export async function loadOwnAsset(userId: number, assetId: string | number) {
  const id = Number(assetId)
  if (!Number.isSafeInteger(id) || id <= 0) return null
  return prisma.aiVideoAsset.findFirst({ where: { id, userId, status: 'VERIFIED', deletedAt: null } })
}

// ------------------------------------------------------------------ multipart

export interface UploadedFile { media: MediaFileDto; fields: Record<string, string> }

/**
 * 解析 multipart/form-data，只收第一个文件（流式写盘）。
 * allowed：扩展名 → 大小上限（字节）；文件以外的文本字段收集到 fields。
 * 没有文件时返回 { media: null, fields }（虚拟人像 sourceUrl 模式用）。
 */
export async function parseUpload(event: H3Event, opts: { ownerId: number; allowed: Record<string, number>; typeError: string; sizeError: (maxBytes: number) => string; kindOverride?: Record<string, { kind: 'image' | 'video'; mime: string }> }): Promise<{ media: MediaFileDto | null; fields: Record<string, string> }> {
  const contentType = getRequestHeader(event, 'content-type') ?? ''
  if (!contentType.toLowerCase().startsWith('multipart/form-data')) bad('请求必须是 multipart/form-data')
  const globalMax = uploadMaxBytes()
  const fields: Record<string, string> = {}
  return new Promise((resolve, reject) => {
    let pending: Promise<MediaFileDto> | null = null
    let finished = false
    const bb = Busboy({ headers: event.node.req.headers, defParamCharset: 'utf8', limits: { files: 1, fields: 10, fieldSize: 8192 } })
    bb.on('field', (name: string, value: string) => { if (!(name in fields)) fields[name] = value })
    bb.on('file', (_name: string, stream: Readable, info: { filename: string }) => {
      if (pending) { stream.resume(); return }
      const originalName = (info.filename || '').replace(/[\\/]/g, '_').slice(-200)
      const ext = extOf(originalName)
      const limit = opts.allowed[ext]
      if (!limit) {
        stream.resume()
        pending = Promise.reject(createError({ statusCode: 400, statusMessage: opts.typeError }))
        pending.catch(() => {})
        return
      }
      const max = Math.min(limit, globalMax)
      const override = opts.kindOverride?.[ext]
      pending = saveStream(stream, { ext, ownerId: opts.ownerId, source: 'upload', originalName, maxBytes: max, ...(override ? { kind: override.kind, mime: override.mime } : {}) })
        .catch(e => {
          stream.resume()
          if ((e as { statusCode?: number }).statusCode === 413) throw createError({ statusCode: 413, statusMessage: opts.sizeError(max) })
          throw createError({ statusCode: 400, statusMessage: `无法解析媒体文件：${(e as Error).message.split('\n')[0]}` })
        })
      pending.catch(() => {})
    })
    const done = (err?: unknown) => {
      if (finished) return
      finished = true
      if (err) return reject(err)
      if (!pending) return resolve({ media: null, fields })
      pending.then(media => resolve({ media, fields }), reject)
    }
    bb.on('close', () => done())
    bb.on('error', (e: unknown) => done(createError({ statusCode: 400, statusMessage: `multipart/form-data 请求格式不合法：${(e as Error).message}` })))
    event.node.req.pipe(bb)
  })
}

/** 上传后发现内容不合格时删除文件与 MediaFile 行 */
export async function discardMedia(m: MediaFileDto) {
  await prisma.mediaFile.delete({ where: { id: m.id } }).catch(() => {})
  const p = keyToPath(m.storageKey)
  if (p) await import('node:fs/promises').then(fs => fs.unlink(p)).catch(() => {})
}
