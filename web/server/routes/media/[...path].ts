/**
 * 媒体文件访问：GET/HEAD /media/<storageKey>
 * - 支持 HTTP Range（单段 bytes=a-b / a- / -n），视频拖动进度条要用；不满足时 416
 * - Content-Type 按扩展名；ETag / Last-Modified / 304；key 是 uuid 或内容哈希，内容不变，缓存 1 年
 * - 防目录穿越：只接受 [A-Za-z0-9._-] 组成、每段不以 . 开头的 key，并校验解析后的路径仍在 MEDIA_DIR 内
 * 不要求登录（与原版 OSS 公网地址一致，<video>/<img>/ffmpeg 都能直接读）；上传得到的 key 含随机 uuid，不可枚举。
 */
import { createReadStream } from 'node:fs'
import { realpath, stat } from 'node:fs/promises'
import { sep } from 'node:path'

export default defineEventHandler(async event => {
  const method = event.method
  if (method !== 'GET' && method !== 'HEAD') {
    setHeader(event, 'Allow', 'GET, HEAD')
    throw createError({ statusCode: 405, statusMessage: 'Method Not Allowed' })
  }
  let key = event.context.params?.path ?? ''
  try { key = decodeURIComponent(key) } catch { throw createError({ statusCode: 400, statusMessage: '非法路径' }) }
  const abs = keyToPath(key)
  if (!abs) throw createError({ statusCode: 404, statusMessage: 'Not Found' })

  let st
  let real
  try {
    real = await realpath(abs)
    st = await stat(real)
  } catch {
    throw createError({ statusCode: 404, statusMessage: 'Not Found' })
  }
  // 符号链接 / 硬链接之外的跳出（realpath 解析后仍须在根目录内）
  const root = await realpath(mediaDir()).catch(() => mediaDir())
  if (!real.startsWith(root + sep) || !st.isFile()) throw createError({ statusCode: 404, statusMessage: 'Not Found' })

  const size = st.size
  const etag = `"${size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`
  const { mime } = mediaTypeOf(extOf(key))
  setHeaders(event, {
    'Content-Type': mime,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'public, max-age=31536000, immutable',
    'ETag': etag,
    'Last-Modified': st.mtime.toUTCString(),
    'X-Content-Type-Options': 'nosniff',
    // 防止 json / srt 等被当成页面打开时执行脚本
    'Content-Security-Policy': "default-src 'none'; media-src 'self'; img-src 'self'; style-src 'unsafe-inline'"
  })

  const inm = getRequestHeader(event, 'if-none-match')
  if (inm && inm.split(',').map(s => s.trim()).includes(etag)) {
    setResponseStatus(event, 304)
    return null
  }

  let start = 0
  let end = size - 1
  const range = getRequestHeader(event, 'range')
  const ifRange = getRequestHeader(event, 'if-range')
  if (range && (!ifRange || ifRange === etag)) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim())
    if (!m || (m[1] === '' && m[2] === '')) {
      setHeader(event, 'Content-Range', `bytes */${size}`)
      throw createError({ statusCode: 416, statusMessage: 'Range Not Satisfiable' })
    }
    if (m[1] === '') {
      // 后缀范围：最后 n 字节
      const n = Number(m[2])
      start = Math.max(0, size - n)
    } else {
      start = Number(m[1])
      end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1)
    }
    if (start >= size || start > end) {
      setHeader(event, 'Content-Range', `bytes */${size}`)
      throw createError({ statusCode: 416, statusMessage: 'Range Not Satisfiable' })
    }
    setResponseStatus(event, 206)
    setHeader(event, 'Content-Range', `bytes ${start}-${end}/${size}`)
  }
  setHeader(event, 'Content-Length', end - start + 1)
  if (method === 'HEAD' || size === 0) return ''
  return sendStream(event, createReadStream(real, { start, end }))
})
