/**
 * multipart 上传接收（BGM 上传 / 替换用）：一个文件 + 若干文本字段。
 * 流式写盘并算 md5，写 MediaFile；扩展名不在白名单、超限都在写盘前后拒绝。
 * 文本字段可能出现在文件之后，所以字段在流结束（close）后一起返回。
 */
import Busboy from 'busboy'
import { unlink } from 'node:fs/promises'
import type { H3Event } from 'h3'
import type { Readable } from 'node:stream'
import type { MediaFileDto, MediaSource } from '../utils/media'
import { fail } from './http'

export interface ReceivedUpload {
  media: MediaFileDto
  fields: Record<string, string>
}

export interface ReceiveOptions {
  /** 允许的扩展名（小写，不带点） */
  exts: readonly string[]
  /** 扩展名不对时的提示 */
  badExtMessage: string
  maxBytes: number
  source: MediaSource
  ownerId: number
}

export async function receiveUpload(event: H3Event, opts: ReceiveOptions): Promise<ReceivedUpload> {
  const contentType = getRequestHeader(event, 'content-type') ?? ''
  if (!contentType.toLowerCase().startsWith('multipart/form-data')) return fail(400, '请用 multipart/form-data 上传文件')
  const declared = Number(getRequestHeader(event, 'content-length') || 0)
  if (declared > opts.maxBytes + 1024 * 1024) return fail(413, `文件超过大小上限 ${Math.round(opts.maxBytes / 1024 / 1024)}MB`)

  const fields: Record<string, string> = {}
  const media = await new Promise<MediaFileDto>((resolve, reject) => {
    let pending: Promise<MediaFileDto> | null = null
    let finished = false
    const bb = Busboy({ headers: event.node.req.headers, defParamCharset: 'utf8', limits: { files: 1, fileSize: opts.maxBytes + 1, fields: 20, fieldSize: 8192 } })
    bb.on('field', (name: string, value: string) => { fields[name] = value })
    bb.on('file', (_name: string, stream: Readable, info: { filename: string }) => {
      if (pending) { stream.resume(); return }
      const originalName = (info.filename || '').replace(/[\\/]/g, '_').slice(-200)
      const ext = extOf(originalName)
      if (!opts.exts.includes(ext)) {
        stream.resume()
        pending = Promise.reject(createError({ statusCode: 400, statusMessage: opts.badExtMessage }))
        pending.catch(() => {})
        return
      }
      pending = saveStream(stream, { ext, ownerId: opts.ownerId, source: opts.source, originalName, maxBytes: opts.maxBytes })
      pending.catch(() => stream.resume())
    })
    const done = (err?: unknown) => {
      if (finished) return
      finished = true
      if (err) return reject(err)
      if (!pending) return reject(createError({ statusCode: 400, statusMessage: '没有收到文件' }))
      pending.then(resolve, e => {
        const status = (e as { statusCode?: number }).statusCode
        reject(status ? e : createError({ statusCode: 400, statusMessage: (e as Error).message.split('\n')[0] }))
      })
    }
    bb.on('close', () => done())
    bb.on('error', (e: unknown) => done(createError({ statusCode: 400, statusMessage: `上传解析失败：${(e as Error).message}` })))
    event.node.req.pipe(bb)
  })
  return { media, fields }
}

/** 丢弃刚保存的媒体（校验失败、内容重复时调用）：删行删文件，失败忽略 */
export async function discardMedia(media: Pick<MediaFileDto, 'id' | 'storageKey'>) {
  await prisma.mediaFile.delete({ where: { id: media.id } }).catch(() => {})
  const abs = keyToPath(media.storageKey)
  if (abs) await unlink(abs).catch(() => {})
}
