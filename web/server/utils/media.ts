/**
 * 统一媒体存储（上传、mock 生成、种子数据、轻加工渲染、人声分离等产物都放这里）。
 *
 * - 根目录：MEDIA_DIR（相对路径按进程工作目录 = web/ 解析，默认 .data/media；Docker 为 /app/.data/media）
 * - 存储 key：`yyyy/mm/<uuid>.<ext>`；种子数据用 `seed/<内容哈希>.<ext>`
 * - 对外地址：`/media/<key>`（server/routes/media/[...path].ts 提供，支持 Range）
 * - 每个文件对应一行 MediaFile（id 为 uuid），记录 md5、时长、宽高、是否有音轨等
 *
 * 本文件不依赖 Nitro 运行时，种子脚本里也能 import；在 Nitro 外使用时先 setMediaDb(prisma)。
 */
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync } from 'node:fs'
import { copyFile, link, mkdir, mkdtemp, rename, rm, stat, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { PrismaClient } from '../generated/prisma/client'
import { probe, readMediaConfig, type ProbeResult } from './ffmpeg'
import { prisma } from './prisma'

// ------------------------------------------------------------------ 类型与常量

export type MediaKind = 'image' | 'video' | 'audio' | 'subtitle' | 'other'
/** 来源：upload=用户上传 generated=mock 生成器 seed=种子 render=轻加工渲染 separation=人声分离 aivideo=AI 视频 mock cover=抽帧封面 */
export type MediaSource = 'upload' | 'generated' | 'seed' | 'render' | 'separation' | 'subtitle' | 'aivideo' | 'cover' | 'other'

/** 能写 MediaFile 的客户端（PrismaClient 或事务客户端） */
export type MediaDb = Pick<PrismaClient, 'mediaFile'>

/** 对外返回的媒体信息（sizeBytes 已从 BigInt 转成 number） */
export interface MediaFileDto {
  id: string
  url: string
  storageKey: string
  kind: MediaKind
  mime: string
  ext: string
  sizeBytes: number
  md5: string
  durationMs: number | null
  width: number | null
  height: number | null
  hasAudio: boolean
  originalName: string | null
  source: string
  ownerId: number | null
  meta: Record<string, unknown> | null
  createdAt: Date
}

/** 扩展名 → [kind, mime] */
export const MEDIA_TYPES: Record<string, [MediaKind, string]> = {
  mp4: ['video', 'video/mp4'], mov: ['video', 'video/quicktime'], webm: ['video', 'video/webm'], mkv: ['video', 'video/x-matroska'],
  png: ['image', 'image/png'], jpg: ['image', 'image/jpeg'], jpeg: ['image', 'image/jpeg'], webp: ['image', 'image/webp'], gif: ['image', 'image/gif'],
  mp3: ['audio', 'audio/mpeg'], wav: ['audio', 'audio/wav'], aac: ['audio', 'audio/aac'], m4a: ['audio', 'audio/mp4'],
  srt: ['subtitle', 'application/x-subrip'], vtt: ['subtitle', 'text/vtt'], json: ['other', 'application/json'], txt: ['other', 'text/plain; charset=utf-8']
}

/** 上传接口的扩展名白名单 */
export const UPLOAD_EXTS = ['mp4', 'mov', 'webm', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'mp3', 'wav', 'aac', 'm4a', 'srt', 'json'] as const

export function mediaTypeOf(ext: string): { kind: MediaKind; mime: string } {
  const t = MEDIA_TYPES[ext.toLowerCase()]
  return t ? { kind: t[0], mime: t[1] } : { kind: 'other', mime: 'application/octet-stream' }
}

export function extOf(nameOrPath: string): string {
  return path.extname(nameOrPath.split('?')[0]!).slice(1).toLowerCase()
}

// ------------------------------------------------------------------ 目录与地址

/** 媒体根目录（绝对路径） */
export function mediaDir(): string {
  return path.resolve(readMediaConfig('MEDIA_DIR', 'mediaDir') || '.data/media')
}

/** 种子媒体合成缓存目录（默认 MEDIA_DIR/.seed-cache；多个开发库可以共用一个） */
export function seedCacheDir(): string {
  const v = process.env.MEDIA_SEED_CACHE_DIR
  return v ? path.resolve(v) : path.join(mediaDir(), '.seed-cache')
}

/** 上传大小上限（字节），MEDIA_UPLOAD_MAX_MB，默认 500MB */
export function uploadMaxBytes(): number {
  const mb = Number(readMediaConfig('MEDIA_UPLOAD_MAX_MB', 'mediaUploadMaxMb') || 500)
  return Math.max(1, Number.isFinite(mb) ? mb : 500) * 1024 * 1024
}

/** 生成新的存储 key：yyyy/mm/<uuid>.<ext> */
export function newStorageKey(ext: string, now = new Date()): string {
  const yyyy = now.getFullYear()
  const mm = String(now.getMonth() + 1).padStart(2, '0')
  return `${yyyy}/${mm}/${randomUUID()}.${ext.toLowerCase()}`
}

/** 存储 key → 对外地址 /media/<key> */
export function publicUrl(key: string): string {
  return `/media/${key.split('/').map(encodeURIComponent).join('/')}`
}

const KEY_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*(\/[A-Za-z0-9][A-Za-z0-9._-]*)*$/

/** 校验存储 key：只允许字母数字 . _ -，每段不能以 . 开头（拒绝 ..、隐藏文件、反斜杠、盘符） */
export function isValidStorageKey(key: string): boolean {
  return key.length <= 300 && KEY_RE.test(key)
}

/** 存储 key → 本地绝对路径（不校验文件是否存在；key 不合法返回 null） */
export function keyToPath(key: string): string | null {
  if (!isValidStorageKey(key)) return null
  const root = mediaDir()
  const abs = path.resolve(root, key)
  return abs.startsWith(root + path.sep) ? abs : null
}

/**
 * 把 `/media/...` 地址（可带域名、query）或存储 key 还原成本地路径；外部 http(s) 地址、非法 key 返回 null。
 * 渲染 worker 用它判断「本地文件直接读，外部地址走下载或 ffmpeg 直接拉流」。
 */
export function resolveMediaPath(urlOrKey: string | null | undefined): string | null {
  if (!urlOrKey) return null
  let s = urlOrKey.trim()
  if (/^https?:\/\//i.test(s)) {
    try {
      const u = new URL(s)
      // 只认本站地址：没有可靠的「本站域名」配置，按路径前缀判断，且只接受 localhost / 127.0.0.1 / 与 MEDIA_PUBLIC_HOST 相同的主机
      const allowed = ['localhost', '127.0.0.1', ...(process.env.MEDIA_PUBLIC_HOST ? [process.env.MEDIA_PUBLIC_HOST] : [])]
      if (!allowed.includes(u.hostname) || !u.pathname.startsWith('/media/')) return null
      s = u.pathname
    } catch { return null }
  }
  s = s.split(/[?#]/)[0]!
  if (s.startsWith('/media/')) s = s.slice('/media/'.length)
  else if (s.startsWith('/')) return null
  try { s = decodeURIComponent(s) } catch { return null }
  return keyToPath(s)
}

/** 地址是否是本站媒体（/media/...） */
export function isLocalMediaUrl(url: string | null | undefined): boolean {
  return !!url && resolveMediaPath(url) !== null
}

// ------------------------------------------------------------------ 数据库

let dbOverride: MediaDb | null = null
/** Nitro 外（种子脚本等）使用前设置 Prisma 客户端 */
export function setMediaDb(db: MediaDb | null) { dbOverride = db }
function getDb(db?: MediaDb): MediaDb { return db ?? dbOverride ?? (prisma as unknown as MediaDb) }

type MediaRow = Awaited<ReturnType<PrismaClient['mediaFile']['findUniqueOrThrow']>>

export function toMediaDto(row: MediaRow): MediaFileDto {
  return {
    id: row.id, url: publicUrl(row.storageKey), storageKey: row.storageKey,
    kind: row.kind as MediaKind, mime: row.mime, ext: row.ext, sizeBytes: Number(row.sizeBytes), md5: row.md5,
    durationMs: row.durationMs, width: row.width, height: row.height, hasAudio: row.hasAudio,
    originalName: row.originalName, source: row.source, ownerId: row.ownerId,
    meta: (row.meta as Record<string, unknown> | null) ?? null, createdAt: row.createdAt
  }
}

/** 按 id 或 /media/ 地址查 MediaFile */
export async function findMedia(idOrUrl: string, db?: MediaDb): Promise<MediaFileDto | null> {
  const d = getDb(db)
  if (/^[0-9a-f-]{36}$/i.test(idOrUrl)) {
    const row = await d.mediaFile.findUnique({ where: { id: idOrUrl } })
    return row ? toMediaDto(row) : null
  }
  const p = resolveMediaPath(idOrUrl)
  if (!p) return null
  const key = path.relative(mediaDir(), p).split(path.sep).join('/')
  const row = await d.mediaFile.findFirst({ where: { storageKey: key }, orderBy: { createdAt: 'desc' } })
  return row ? toMediaDto(row) : null
}

// ------------------------------------------------------------------ 保存

export interface SaveMediaOptions {
  /** 扩展名（不带点）。saveFile 缺省取源文件扩展名，saveBuffer / saveStream 缺省取 originalName 的扩展名 */
  ext?: string
  ownerId?: number | null
  source?: MediaSource
  originalName?: string | null
  /** 覆盖按扩展名推断的 kind / mime */
  kind?: MediaKind
  mime?: string
  /** 附加信息：transcript（台词时间轴）、waveform、style 等 */
  meta?: Record<string, unknown>
  /** 指定存储 key（如 seed/<hash>.mp4）；不传则 yyyy/mm/<uuid>.<ext> */
  storageKey?: string
  /** 是否用 ffprobe 补齐时长与宽高，默认 true（只对 image / video / audio 生效） */
  probe?: boolean
  /** 已知的探测结果（跳过 ffprobe） */
  probed?: Partial<ProbeResult>
  /** 已知的 md5（跳过计算） */
  md5?: string
  /** saveFile：移动而不是复制（源文件在临时目录时用） */
  move?: boolean
  /** 写入哪个 Prisma 客户端（默认 Nitro 的 prisma 或 setMediaDb 设置的客户端） */
  db?: MediaDb
}

/** 计算文件 md5 */
export async function md5File(absPath: string): Promise<string> {
  const h = createHash('md5')
  await pipeline(createReadStream(absPath), h)
  return h.digest('hex')
}

async function placeFile(src: string, dest: string, move: boolean) {
  await mkdir(path.dirname(dest), { recursive: true })
  if (move) {
    try { await rename(src, dest); return } catch { /* 跨盘：退回复制 */ }
  }
  await copyFile(src, dest)
  if (move) await unlink(src).catch(() => {})
}

/**
 * 对已经放在 MEDIA_DIR 里的文件补齐信息并写 MediaFile（ffprobe + md5 + 大小）。
 * absPath 必须在 MEDIA_DIR 内。
 */
export async function probeAndRecord(absPath: string, opts: SaveMediaOptions = {}): Promise<MediaFileDto> {
  const root = mediaDir()
  const rel = path.relative(root, absPath)
  if (rel.startsWith('..') || path.isAbsolute(rel)) throw new Error(`文件不在 MEDIA_DIR 内：${absPath}`)
  const key = rel.split(path.sep).join('/')
  const ext = (opts.ext ?? extOf(absPath)).toLowerCase()
  const t = mediaTypeOf(ext)
  const kind = opts.kind ?? t.kind
  const st = await stat(absPath)
  const md5 = opts.md5 ?? await md5File(absPath)
  let info: Partial<ProbeResult> = opts.probed ?? {}
  if (!opts.probed && opts.probe !== false && (kind === 'video' || kind === 'audio' || kind === 'image')) {
    try { info = await probe(absPath) } catch (e) {
      if (kind !== 'image') throw new Error(`无法解析媒体文件：${(e as Error).message.split('\n')[0]}`)
    }
  }
  const row = await getDb(opts.db).mediaFile.create({
    data: {
      ownerId: opts.ownerId ?? null, kind, mime: opts.mime ?? t.mime, ext, sizeBytes: BigInt(st.size), md5,
      durationMs: kind === 'image' ? null : info.durationMs ?? null, width: info.width ?? null, height: info.height ?? null,
      hasAudio: kind === 'audio' ? true : !!info.hasAudio, storageKey: key, originalName: opts.originalName ?? null,
      source: opts.source ?? 'other', meta: (opts.meta ?? undefined) as never, createdAt: new Date()
    }
  })
  return toMediaDto(row)
}

/** 保存本地文件（复制；opts.move=true 时移动） */
export async function saveFile(fromPath: string, opts: SaveMediaOptions = {}): Promise<MediaFileDto> {
  const ext = (opts.ext ?? extOf(fromPath)) || 'bin'
  const key = opts.storageKey ?? newStorageKey(ext)
  const dest = keyToPath(key)
  if (!dest) throw new Error(`非法的存储 key：${key}`)
  await placeFile(fromPath, dest, !!opts.move)
  try {
    return await probeAndRecord(dest, { ...opts, ext })
  } catch (e) {
    if (!opts.storageKey) await unlink(dest).catch(() => {})
    throw e
  }
}

/** 保存内存数据 */
export async function saveBuffer(buf: Buffer | Uint8Array, opts: SaveMediaOptions = {}): Promise<MediaFileDto> {
  const ext = (opts.ext ?? (opts.originalName ? extOf(opts.originalName) : '')) || 'bin'
  const key = opts.storageKey ?? newStorageKey(ext)
  const dest = keyToPath(key)
  if (!dest) throw new Error(`非法的存储 key：${key}`)
  await mkdir(path.dirname(dest), { recursive: true })
  const { writeFile } = await import('node:fs/promises')
  await writeFile(dest, buf)
  const md5 = opts.md5 ?? createHash('md5').update(buf).digest('hex')
  try {
    return await probeAndRecord(dest, { ...opts, ext, md5 })
  } catch (e) {
    if (!opts.storageKey) await unlink(dest).catch(() => {})
    throw e
  }
}

/**
 * 保存流（上传、下载远程文件）。maxBytes 超限时中止并删除半成品，抛出 statusCode=413 的错误。
 * 写入时同步计算 md5，不需要再读一遍文件。
 */
export async function saveStream(stream: Readable | ReadableStream<Uint8Array>, opts: SaveMediaOptions & { maxBytes?: number } = {}): Promise<MediaFileDto> {
  const ext = (opts.ext ?? (opts.originalName ? extOf(opts.originalName) : '')) || 'bin'
  const key = opts.storageKey ?? newStorageKey(ext)
  const dest = keyToPath(key)
  if (!dest) throw new Error(`非法的存储 key：${key}`)
  await mkdir(path.dirname(dest), { recursive: true })
  const node = stream instanceof Readable ? stream : Readable.fromWeb(stream as never)
  const hash = createHash('md5')
  let size = 0
  const limit = opts.maxBytes ?? Number.POSITIVE_INFINITY
  const tmp = `${dest}.part`
  try {
    await pipeline(node, async function* (src: AsyncIterable<Buffer>) {
      for await (const chunk of src) {
        size += chunk.length
        if (size > limit) throw Object.assign(new Error(`文件超过大小上限 ${Math.round(limit / 1024 / 1024)}MB`), { statusCode: 413 })
        hash.update(chunk)
        yield chunk
      }
    }, createWriteStream(tmp))
    await rename(tmp, dest)
  } catch (e) {
    await rm(tmp, { force: true }).catch(() => {})
    throw e
  }
  try {
    return await probeAndRecord(dest, { ...opts, ext, md5: hash.digest('hex') })
  } catch (e) {
    await unlink(dest).catch(() => {})
    throw e
  }
}

/**
 * 把缓存目录里的文件放到 MEDIA_DIR 的指定 key（同盘优先硬链接，失败则复制）。已存在则跳过。
 * 种子数据用：多个开发库共用一份合成结果。
 */
export async function linkIntoMedia(srcAbs: string, key: string): Promise<string> {
  const dest = keyToPath(key)
  if (!dest) throw new Error(`非法的存储 key：${key}`)
  if (existsSync(dest)) return dest
  await mkdir(path.dirname(dest), { recursive: true })
  try { await link(srcAbs, dest) } catch { await copyFile(srcAbs, dest) }
  return dest
}

// ------------------------------------------------------------------ 临时目录

/** 在系统临时目录建一个工作目录，fn 结束后删除（无论成功失败） */
export async function withTempDir<T>(prefix: string, fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(path.join(tmpdir(), `agent-${prefix}-`))
  try {
    return await fn(dir)
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}
