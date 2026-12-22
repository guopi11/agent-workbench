/**
 * 上传媒体：POST /api/media/upload（登录即可，multipart/form-data，字段名任意，只收第一个文件）
 * 白名单：mp4/mov/webm/png/jpg/jpeg/webp/gif/mp3/wav/aac/m4a/srt/json；大小上限 MEDIA_UPLOAD_MAX_MB（默认 500MB）
 * 流式写盘（不整包读进内存），写入时算 md5，保存后用 ffprobe 补齐时长与宽高；解析不了的媒体直接拒绝。
 * 响应：{ id, url, kind, mime, durationMs, width, height, sizeBytes, md5, hasAudio, originalName }
 */
import Busboy from 'busboy'
import { readFile, unlink } from 'node:fs/promises'
import type { Readable } from 'node:stream'
import type { MediaFileDto } from '../../utils/media'

export default defineEventHandler(async event => {
  const user = await requireUser(event)
  await rateLimit(event, 'media-upload', 60, 60)

  const contentType = getRequestHeader(event, 'content-type') ?? ''
  if (!contentType.toLowerCase().startsWith('multipart/form-data')) throw createError({ statusCode: 400, statusMessage: '请用 multipart/form-data 上传文件' })
  const max = uploadMaxBytes()
  const declared = Number(getRequestHeader(event, 'content-length') || 0)
  if (declared > max + 1024 * 1024) throw createError({ statusCode: 413, statusMessage: `文件超过大小上限 ${Math.round(max / 1024 / 1024)}MB` })

  const saved = await new Promise<MediaFileDto>((resolve, reject) => {
    let pending: Promise<MediaFileDto> | null = null
    let finished = false
    // defParamCharset：文件名按 UTF-8 解析（busboy 默认 latin1，中文文件名会乱码）
    const bb = Busboy({ headers: event.node.req.headers, defParamCharset: 'utf8', limits: { files: 1, fileSize: max + 1, fields: 20, fieldSize: 4096 } })
    bb.on('file', (_name: string, stream: Readable, info: { filename: string }) => {
      if (pending) { stream.resume(); return }
      const originalName = (info.filename || '').replace(/[\\/]/g, '_').slice(-200)
      const ext = extOf(originalName)
      if (!(UPLOAD_EXTS as readonly string[]).includes(ext)) {
        stream.resume()
        pending = Promise.reject(createError({ statusCode: 400, statusMessage: `不支持的文件类型：${ext || '无扩展名'}，仅支持 ${UPLOAD_EXTS.join('/')}` }))
        pending.catch(() => {})
        return
      }
      pending = saveStream(stream, { ext, ownerId: user.id, source: 'upload', originalName, maxBytes: max })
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

  // 内容与扩展名是否一致
  const reasons: string[] = []
  if (saved.kind === 'video' && !(saved.width && saved.height)) reasons.push('视频文件没有可用的画面')
  if (saved.kind === 'audio' && !saved.durationMs) reasons.push('音频文件无法解析')
  if (saved.kind === 'image' && !(saved.width && saved.height)) reasons.push('图片文件无法解析')
  if (saved.ext === 'json' || saved.ext === 'srt') {
    const abs = keyToPath(saved.storageKey)!
    const text = await readFile(abs, 'utf8')
    if (saved.ext === 'json') { try { JSON.parse(text) } catch { reasons.push('JSON 格式不正确') } }
    if (saved.ext === 'srt' && !/-->/.test(text)) reasons.push('SRT 内容不正确')
  }
  if (reasons.length) {
    await prisma.mediaFile.delete({ where: { id: saved.id } }).catch(() => {})
    await unlink(keyToPath(saved.storageKey)!).catch(() => {})
    throw createError({ statusCode: 400, statusMessage: reasons[0] })
  }

  return {
    id: saved.id, url: saved.url, kind: saved.kind, mime: saved.mime, durationMs: saved.durationMs, width: saved.width, height: saved.height,
    sizeBytes: saved.sizeBytes, md5: saved.md5, hasAudio: saved.hasAudio, originalName: saved.originalName
  }
})
