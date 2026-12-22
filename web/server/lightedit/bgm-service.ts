/**
 * BGM 库：上传（个人 md5 去重、全局复用文件）、个人列表、全局列表、详情、替换、重命名、删除、收藏。
 *
 * - 系统 BGM：BgmPersonalRecord.userId = 1（admin）且 isSystem = true，所有人可见，只有 admin 本人能改。
 * - BgmFile 按 md5 全局唯一；多人上传同一文件共用一行，后上传的文件副本会被丢弃。
 * - 列表数据量小（BGM 库按百计），收藏置顶需要和排序一起处理，所以先取全部匹配行再在内存里排序分页，上限 5000 行。
 */
import { z } from 'zod'
import type { H3Event } from 'h3'
import { Prisma, type BgmFile, type BgmPersonalRecord } from '../generated/prisma/client'
import type { SessionUser } from '../utils/auth'
import { BGM_MESSAGES, BGM_UPLOAD_EXTS, type BgmItem, type BgmListReq, type BgmUploadResp, type PageResp } from '../../shared/lightedit'
import { fail } from './http'
import { discardMedia, receiveUpload } from './multipart'
import { bizDayStart, round } from './util'

const LIST_CAP = 5000
const BGM_MAX_BYTES = 100 * 1024 * 1024

const text = (max: number) => z.string().trim().max(max).optional().or(z.literal('').transform(() => undefined))
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式应为 yyyy-MM-dd').optional().or(z.literal('').transform(() => undefined))

export const bgmListSchema = z.object({
  pageNum: z.number().int().min(1).max(100000).optional().default(1),
  pageSize: z.number().int().min(1).max(100).optional().default(20),
  name: text(100),
  keyword: text(100),
  bgmFileId: z.number().int().positive().optional(),
  category: text(40),
  durationRange: z.enum(['0-15', '15-30', '30-60', '60-180', '180-300', '300+']).optional(),
  uploadTimeStart: day,
  uploadTimeEnd: day,
  sortField: z.enum(['duration', 'usageCount', 'createTime']).optional(),
  sortOrder: z.enum(['asc', 'desc']).optional(),
  uploaderUserId: z.number().int().positive().optional(),
  userName: text(60),
  systemOnly: z.boolean().optional()
})

export const bgmRenameSchema = z.object({
  newName: z.string().trim().min(1, BGM_MESSAGES.nameRequired).max(100, BGM_MESSAGES.nameTooLong),
  category: z.string().trim().max(40).optional()
})

const RANGES: Record<NonNullable<BgmListReq['durationRange']>, [number, number | null]> = {
  '0-15': [0, 15], '15-30': [15, 30], '30-60': [30, 60], '60-180': [60, 180], '180-300': [180, 300], '300+': [300, null]
}

type RecordWithFile = BgmPersonalRecord & { bgmFile: BgmFile }

function itemOf(r: RecordWithFile, favorited: boolean): BgmItem {
  return {
    id: r.id,
    bgmFileId: r.bgmFileId,
    name: r.name,
    url: r.bgmFile.fileUrl,
    duration: round((r.bgmFile.durationMs ?? 0) / 1000, 2),
    category: r.category,
    format: r.bgmFile.format,
    fileSize: r.bgmFile.fileSize === null ? null : Number(r.bgmFile.fileSize),
    isSystem: r.isSystem,
    favorited,
    uploaderUserId: r.userId,
    uploaderName: r.userName,
    usageCount: r.usageCount,
    createTime: r.createdAt.toISOString()
  }
}

function uploadRespOf(r: RecordWithFile): BgmUploadResp {
  return {
    id: r.id, bgmFileId: r.bgmFileId, name: r.name, url: r.bgmFile.fileUrl, duration: round((r.bgmFile.durationMs ?? 0) / 1000, 2),
    category: r.category, fileHash: r.bgmFile.fileHash, fileSize: Number(r.bgmFile.fileSize ?? 0), format: r.bgmFile.format
  }
}

function checkName(name: string | undefined): string {
  const n = (name ?? '').trim()
  if (!n) return fail(400, BGM_MESSAGES.nameRequired)
  if (n.length > 100) return fail(400, BGM_MESSAGES.nameTooLong)
  return n
}

/** 接收上传并找到或创建 BgmFile；新文件与已有文件重复时丢弃刚存的副本 */
async function receiveBgmFile(event: H3Event, user: SessionUser) {
  const { media, fields } = await receiveUpload(event, {
    exts: BGM_UPLOAD_EXTS, badExtMessage: BGM_MESSAGES.badFormat, maxBytes: BGM_MAX_BYTES, source: 'upload', ownerId: user.id
  })
  if (media.kind !== 'audio' || !media.durationMs) {
    await discardMedia(media)
    return fail(400, '音频文件无法解析，请检查文件是否损坏')
  }
  const existing = await prisma.bgmFile.findUnique({ where: { fileHash: media.md5 } })
  if (existing) {
    await discardMedia(media)
    return { file: existing, fields, reused: true }
  }
  const file = await prisma.bgmFile.create({
    data: {
      fileHash: media.md5, fileUrl: media.url, fileKey: media.storageKey, mediaFileId: media.id, fileSize: BigInt(media.sizeBytes),
      durationMs: media.durationMs, format: media.ext, originalName: media.originalName
    }
  }).catch(async e => {
    // 并发上传同一文件：另一个请求先写入了
    if ((e as { code?: string }).code !== 'P2002') throw e
    await discardMedia(media)
    return prisma.bgmFile.findUniqueOrThrow({ where: { fileHash: media.md5 } })
  })
  return { file, fields, reused: false }
}

export async function uploadBgm(event: H3Event, user: SessionUser): Promise<BgmUploadResp> {
  const { file, fields } = await receiveBgmFile(event, user)
  const name = checkName(fields.name)
  const category = fields.category?.trim().slice(0, 40) || null
  const dup = await prisma.bgmPersonalRecord.findFirst({ where: { userId: user.id, bgmFileId: file.id, deletedAt: null } })
  if (dup) return fail(400, BGM_MESSAGES.duplicate(dup.name, dup.id))
  const rec = await prisma.bgmPersonalRecord.create({
    data: { userId: user.id, userName: user.nickname, bgmFileId: file.id, name, category },
    include: { bgmFile: true }
  })
  return uploadRespOf(rec)
}

export async function replaceBgm(event: H3Event, user: SessionUser, id: number): Promise<BgmUploadResp> {
  const rec = await prisma.bgmPersonalRecord.findFirst({ where: { id, deletedAt: null } })
  if (!rec) return fail(404, 'BGM 不存在')
  if (rec.userId !== user.id) return fail(403, BGM_MESSAGES.forbidden)
  const { file, fields } = await receiveBgmFile(event, user)
  if (fields.version !== undefined && Number(fields.version) !== rec.version) return fail(409, 'BGM 已被更新，请刷新后重试')
  if (file.id === rec.bgmFileId) return fail(400, '新文件与当前 BGM 相同')
  const dup = await prisma.bgmPersonalRecord.findFirst({ where: { userId: user.id, bgmFileId: file.id, deletedAt: null, id: { not: id } } })
  if (dup) return fail(400, BGM_MESSAGES.duplicate(dup.name, dup.id))
  const cas = await prisma.bgmPersonalRecord.updateMany({
    where: { id, version: rec.version, deletedAt: null },
    data: { bgmFileId: file.id, version: rec.version + 1, replaceReason: fields.replaceReason?.trim().slice(0, 200) || null }
  })
  if (!cas.count) return fail(409, 'BGM 已被更新，请刷新后重试')
  return uploadRespOf(await prisma.bgmPersonalRecord.findUniqueOrThrow({ where: { id }, include: { bgmFile: true } }))
}

function buildWhere(q: z.infer<typeof bgmListSchema>, base: Prisma.BgmPersonalRecordWhereInput): Prisma.BgmPersonalRecordWhereInput {
  const and: Prisma.BgmPersonalRecordWhereInput[] = [base]
  if (q.name) and.push({ name: { contains: q.name, mode: 'insensitive' } })
  if (q.keyword) {
    const asId = /^\d+$/.test(q.keyword) ? Number(q.keyword) : null
    and.push({ OR: [{ name: { contains: q.keyword, mode: 'insensitive' } }, ...(asId !== null && asId < 2_000_000_000 ? [{ id: asId }] : [])] })
  }
  if (q.bgmFileId) and.push({ bgmFileId: q.bgmFileId })
  if (q.category) and.push({ category: q.category })
  if (q.durationRange) {
    const [lo, hi] = RANGES[q.durationRange]
    and.push({ bgmFile: { durationMs: { gte: lo * 1000, ...(hi === null ? {} : { lt: hi * 1000 }) } } })
  }
  const from = q.uploadTimeStart ? bizDayStart(q.uploadTimeStart) : null
  const to = q.uploadTimeEnd ? bizDayStart(q.uploadTimeEnd) : null
  if (from || to) and.push({ createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lt: new Date(to.getTime() + 86_400_000) } : {}) } })
  if (q.uploaderUserId) and.push({ userId: q.uploaderUserId })
  if (q.userName) and.push({ userName: { contains: q.userName, mode: 'insensitive' } })
  if (q.systemOnly) and.push({ isSystem: true })
  return { AND: and }
}

async function listBgm(user: SessionUser, q: z.infer<typeof bgmListSchema>, base: Prisma.BgmPersonalRecordWhereInput, favoritesFirst: boolean): Promise<PageResp<BgmItem>> {
  const [rows, favs] = await Promise.all([
    prisma.bgmPersonalRecord.findMany({ where: buildWhere(q, base), include: { bgmFile: true }, take: LIST_CAP }),
    prisma.bgmFavorite.findMany({ where: { userId: user.id }, select: { recordId: true } })
  ])
  const favSet = new Set(favs.map(f => f.recordId))
  const dir = (q.sortOrder ?? 'desc') === 'asc' ? 1 : -1
  const key = (r: RecordWithFile) => q.sortField === 'duration' ? (r.bgmFile.durationMs ?? 0) : q.sortField === 'usageCount' ? r.usageCount : r.createdAt.getTime()
  rows.sort((a, b) => {
    if (favoritesFirst) {
      const fa = favSet.has(a.id) ? 1 : 0
      const fb = favSet.has(b.id) ? 1 : 0
      if (fa !== fb) return fb - fa
    }
    return (key(a) - key(b)) * dir || b.id - a.id
  })
  const start = (q.pageNum - 1) * q.pageSize
  return { rows: rows.slice(start, start + q.pageSize).map(r => itemOf(r, favSet.has(r.id))), total: rows.length }
}

/**
 * 个人列表：本人上传的 + 本人收藏的（含系统和他人的记录），收藏置顶。
 * 收藏他人 / 系统 BGM 是为了把它们放进自己的常用列表，所以收藏的记录必须出现在这里。
 */
export function listPersonalBgm(user: SessionUser, q: z.infer<typeof bgmListSchema>) {
  return listBgm(user, q, { deletedAt: null, OR: [{ userId: user.id }, { favorites: { some: { userId: user.id } } }] }, true)
}

/** 全局列表：所有人上传的 + 系统 BGM */
export function listGlobalBgm(user: SessionUser, q: z.infer<typeof bgmListSchema>) {
  return listBgm(user, q, { deletedAt: null }, false)
}

export async function bgmDetail(user: SessionUser, id: number): Promise<BgmItem> {
  const rec = await prisma.bgmPersonalRecord.findFirst({ where: { id, deletedAt: null }, include: { bgmFile: true } })
  if (!rec) return fail(404, 'BGM 不存在')
  const isAdmin = user.role === 'admin' || user.permissions.includes('*')
  if (!isAdmin && rec.userId !== user.id && !rec.isSystem) return fail(403, BGM_MESSAGES.forbidden)
  const fav = await prisma.bgmFavorite.findUnique({ where: { userId_recordId: { userId: user.id, recordId: id } } })
  return itemOf(rec, !!fav)
}

async function ownRecord(user: SessionUser, id: number) {
  const rec = await prisma.bgmPersonalRecord.findFirst({ where: { id, deletedAt: null } })
  if (!rec) return fail(404, 'BGM 不存在')
  if (rec.userId !== user.id) return fail(403, BGM_MESSAGES.forbidden)
  return rec
}

export async function renameBgm(user: SessionUser, id: number, body: z.infer<typeof bgmRenameSchema>) {
  await ownRecord(user, id)
  await prisma.bgmPersonalRecord.update({ where: { id }, data: { name: body.newName, ...(body.category !== undefined ? { category: body.category || null } : {}) } })
  return { ok: true }
}

export async function deleteBgm(user: SessionUser, id: number) {
  await ownRecord(user, id)
  await prisma.bgmPersonalRecord.update({ where: { id }, data: { deletedAt: new Date() } })
  return { ok: true }
}

export async function favoriteBgm(user: SessionUser, id: number, on: boolean) {
  const rec = await prisma.bgmPersonalRecord.findFirst({ where: { id, deletedAt: null }, select: { id: true } })
  if (!rec) return fail(404, 'BGM 不存在')
  if (on) {
    await prisma.bgmFavorite.upsert({ where: { userId_recordId: { userId: user.id, recordId: id } }, create: { userId: user.id, recordId: id }, update: {} })
  } else {
    await prisma.bgmFavorite.deleteMany({ where: { userId: user.id, recordId: id } })
  }
  return { ok: true }
}
