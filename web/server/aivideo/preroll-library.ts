/**
 * 前贴库服务（原 MaterialPrerollController / Service，对应 /api/patch-library/**）：
 * 列表 / 详情 / 创建（同文件覆盖更新）/ 编辑 / 删除、标签、AI 视频组、前贴分析、保存到前贴库（来自 AI 视频任务）。
 *
 * 权限：查看 content:patchLibrary:view，增删改 content:patchLibrary:edit（接口层检查）；
 * 另有归属校验：编辑 / 删除贴片限本人或管理员；AI 视频组与视频限上传人或管理员。
 *
 * 与原版的差异（已在设计文档登记）：
 * - 同 md5 + 类型 + 产品线已存在时覆盖更新，但如果原记录是别人上传的且当前用户不是管理员，改为报错，避免覆盖他人数据；
 * - 视频只接受站内上传的地址（/media/...），不接受外部地址（没有 COS，且需要 md5）；
 * - 保存自 AI 视频任务时写 sourceTaskId 回链、patchContentType = 1（AI前贴）。
 */
import { z } from 'zod'
import { Prisma, type AiVideoTask, type MaterialPreroll, type PatchTag } from '../generated/prisma/client'
import type { SessionUser } from '../utils/auth'
import type { MediaFileDto } from '../utils/media'
import {
  AI_VIDEO_MESSAGES, PATCH_LIBRARY_LIMITS, PATCH_LIBRARY_MESSAGES, PATCH_LIBRARY_PRODUCT_LINES, USAGE_LEVELS,
  type PatchTagItem, type PrerollAiVideoGroupItem, type PrerollDetail, type PrerollListItem, type PrerollListParams,
  type SavePreRollToLibraryResult, type UsageLevel
} from '#shared/aivideo'
import { bad, canonicalJson, cnDate, cnMinute, notFound, sha256 } from './common'
import type { PrerollAnalysisLatest, PrerollAnalysisTask, PrerollAnalysisResult } from './types'
import type { PrerollAnalysisPayload } from './preroll-analysis'
import { kickAiVideoWorker } from './worker-kick'

const isAdmin = (u: SessionUser) => u.role === 'admin' || u.permissions.includes('*')
const isUnique = (e: unknown) => (e as { code?: string })?.code === 'P2002'

// ------------------------------------------------------------------ 映射

const LIST_INCLUDE = {
  drama: { select: { name: true } },
  tags: { include: { tag: true }, orderBy: { createdAt: 'asc' } },
  aiVideoGroups: { where: { deletedAt: null }, orderBy: { id: 'asc' }, include: { videos: { where: { deletedAt: null }, select: { id: true } } } }
} satisfies Prisma.MaterialPrerollInclude

type ListRow = Prisma.MaterialPrerollGetPayload<{ include: typeof LIST_INCLUDE }>

function toListItem(p: ListRow): PrerollListItem {
  return {
    id: p.id, patchCode: p.patchCode, prerollName: p.prerollName, patchCopy: p.patchCopy, patchContentType: p.patchContentType,
    usageLevel: (p.usageLevel as UsageLevel | null) ?? null, usageNotice: p.usageNotice, productLine: p.productLine, languageCode: p.languageCode,
    dramaId: p.dramaId, dramaName: p.drama?.name ?? null, videoUrl: p.videoUrl, coverUrl: p.coverUrl, videoDuration: p.videoDuration,
    videoSize: p.videoSize === null ? null : Number(p.videoSize),
    tags: p.tags.map(t => ({ id: t.tag.id, tagName: t.tag.tagName })),
    aiPrompts: p.aiVideoGroups.map(g => ({ groupId: g.id, groupName: g.groupName, aiPrompt: g.aiPrompt })),
    aiVideoCount: p.aiVideoGroups.reduce((n, g) => n + g.videos.length, 0),
    aiVideoGroupCount: p.aiVideoGroups.length,
    uploadBy: p.uploadBy, uploadById: p.uploadById, updateTime: p.updatedAt.toISOString()
  }
}

const GROUP_INCLUDE = { videos: { where: { deletedAt: null }, orderBy: [{ sort: 'asc' }, { id: 'asc' }] } } satisfies Prisma.MaterialPrerollAiVideoGroupInclude
type GroupRow = Prisma.MaterialPrerollAiVideoGroupGetPayload<{ include: typeof GROUP_INCLUDE }>

function toGroupItem(g: GroupRow): PrerollAiVideoGroupItem {
  return {
    id: g.id, prerollId: g.prerollId, groupName: g.groupName, aiPrompt: g.aiPrompt, uploadBy: g.uploadBy, uploadById: g.uploadById, createTime: g.createdAt.toISOString(),
    videos: g.videos.map(v => ({ id: v.id, groupId: v.groupId, videoUrl: v.videoUrl, firstFrameUrl: v.firstFrameUrl, videoDuration: v.videoDuration, videoSize: v.videoSize === null ? null : Number(v.videoSize), sort: v.sort }))
  }
}

// ------------------------------------------------------------------ 列表

const DURATION_RANGES: Record<string, Prisma.FloatNullableFilter> = {
  LE_5: { lte: 5 }, GT_5_LE_15: { gt: 5, lte: 15 }, GT_15_LE_30: { gt: 15, lte: 30 }, GT_30_LE_45: { gt: 30, lte: 45 }, GT_45: { gt: 45 }
}

/** query 里的整数列表：tagIds=1,2 或重复 key */
function intList(v: unknown): number[] {
  const arr = Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : []
  return [...new Set(arr.map(x => Number(String(x).trim())).filter(n => Number.isSafeInteger(n) && n > 0))]
}

export function parseListParams(q: Record<string, unknown>): PrerollListParams {
  const num = (v: unknown) => (v === undefined || v === '' ? undefined : Number(v))
  const pageNum = num(q.pageNum) ?? 1
  const pageSize = num(q.pageSize) ?? 10
  if (!Number.isInteger(pageNum) || pageNum < 1 || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) bad('pageNum / pageSize 不合法')
  const text = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined)
  const level = text(q.durationLevel, 20)
  if (level && level !== 'ALL' && !(level in DURATION_RANGES)) bad('durationLevel 不合法')
  const pct = q.patchContentType === undefined || q.patchContentType === '' || q.patchContentType === 'ALL' ? 'ALL' : Number(q.patchContentType)
  if (pct !== 'ALL' && ![0, 1, 2, 3].includes(pct as number)) bad('patchContentType 不合法')
  return {
    pageNum, pageSize, prerollName: text(q.prerollName, 100), patchCode: text(q.patchCode, 64), tagIds: intList(q.tagIds),
    durationLevel: (level as PrerollListParams['durationLevel']) ?? 'ALL', patchContentType: pct as PrerollListParams['patchContentType'],
    uploadById: num(q.uploadById), productLine: text(q.productLine, 32), dramaId: num(q.dramaId)
  }
}

function listWhere(q: PrerollListParams): Prisma.MaterialPrerollWhereInput {
  const and: Prisma.MaterialPrerollWhereInput[] = [{ deletedAt: null, patchType: 1 }]
  if (q.prerollName) and.push({ prerollName: { contains: q.prerollName, mode: 'insensitive' } })
  if (q.patchCode) and.push({ patchCode: q.patchCode })
  if (q.tagIds?.length) and.push({ tags: { some: { tagId: { in: q.tagIds } } } })
  if (q.durationLevel && q.durationLevel !== 'ALL') and.push({ videoDuration: DURATION_RANGES[q.durationLevel] })
  if (q.patchContentType !== undefined && q.patchContentType !== 'ALL') and.push({ patchContentType: q.patchContentType === 0 ? null : q.patchContentType })
  if (q.uploadById) and.push({ uploadById: q.uploadById })
  if (q.productLine) and.push({ productLine: q.productLine })
  if (q.dramaId) and.push({ dramaId: q.dramaId })
  return { AND: and }
}

export async function listPrerolls(q: PrerollListParams) {
  const where = listWhere(q)
  const [total, rows] = await Promise.all([
    prisma.materialPreroll.count({ where }),
    prisma.materialPreroll.findMany({ where, include: LIST_INCLUDE, orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }], skip: (q.pageNum - 1) * q.pageSize, take: q.pageSize })
  ])
  return { rows: rows.map(toListItem), total }
}

/** 某产品线可用的前贴：该产品线专属 + 通用（productLine 为空），最多 200 条 */
export async function listByProductLine(productLine: string): Promise<PrerollListItem[]> {
  const rows = await prisma.materialPreroll.findMany({
    where: { deletedAt: null, patchType: 1, OR: [{ productLine }, { productLine: null }] },
    include: LIST_INCLUDE, orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }], take: 200
  })
  return rows.map(toListItem)
}

export async function getPrerollDetail(user: SessionUser, id: number): Promise<PrerollDetail> {
  const p = await prisma.materialPreroll.findFirst({ where: { id, deletedAt: null }, include: LIST_INCLUDE })
  if (!p) return notFound('前贴不存在')
  const groups = await prisma.materialPrerollAiVideoGroup.findMany({ where: { prerollId: id, deletedAt: null }, include: GROUP_INCLUDE, orderBy: { id: 'asc' } })
  return {
    ...toListItem(p),
    patchStartMs: p.patchStartMs, patchEndMs: p.patchEndMs, sourceTaskId: p.sourceTaskId === null ? null : String(p.sourceTaskId),
    groups: groups.map(toGroupItem),
    canEditPreroll: p.uploadById === user.id || isAdmin(user),
    canEditAiVideo: isAdmin(user) || groups.some(g => g.uploadById === user.id)
  }
}

export async function searchUploaders(keyword: string) {
  const k = keyword.trim().slice(0, 30)
  const users = await prisma.user.findMany({
    where: { status: 'active', ...(k ? { OR: [{ nickname: { contains: k, mode: 'insensitive' } }, { username: { contains: k, mode: 'insensitive' } }] } : {}) },
    select: { id: true, nickname: true }, orderBy: { id: 'asc' }, take: 20
  })
  return users
}

// ------------------------------------------------------------------ 视频与标签

/** 站内上传的视频：必须是 /media/... 且在 MediaFile 里是可用的视频 */
async function resolveVideo(url: string, label = '视频'): Promise<MediaFileDto> {
  if (!/^\/media\/[^?#]+$/.test(url)) bad(`${label}地址必须是站内上传的视频（/media/...）`)
  const m = await findMedia(url)
  if (!m || m.kind !== 'video' || !m.width || !m.height) bad(`${label}不存在或不是有效的视频文件`)
  return m
}

async function resolveTags(tags: Array<number | string>): Promise<number[]> {
  if (tags.length < 1) bad('请至少添加 1 个标签')
  if (tags.length > PATCH_LIBRARY_LIMITS.tagMaxCount) bad(PATCH_LIBRARY_MESSAGES.tooManyTags)
  const ids = new Set<number>()
  const names: string[] = []
  for (const t of tags) {
    if (typeof t === 'number') {
      if (!Number.isSafeInteger(t) || t <= 0) bad('标签 ID 不合法')
      ids.add(t)
    } else {
      const n = String(t).trim()
      if (!n || n.length > PATCH_LIBRARY_LIMITS.tagNameMax) bad(`标签名称不能为空且不能超过 ${PATCH_LIBRARY_LIMITS.tagNameMax} 个字`)
      names.push(n)
    }
  }
  if (ids.size) {
    const found = await prisma.patchTag.count({ where: { id: { in: [...ids] } } })
    if (found !== ids.size) bad('标签不存在')
  }
  for (const n of new Set(names)) ids.add((await upsertTag(n)).id)
  if (ids.size > PATCH_LIBRARY_LIMITS.tagMaxCount) bad(PATCH_LIBRARY_MESSAGES.tooManyTags)
  return [...ids]
}

async function upsertTag(name: string, createdById?: number): Promise<PatchTag> {
  const hit = await prisma.patchTag.findUnique({ where: { tagName: name } })
  if (hit) return hit
  try {
    return await prisma.patchTag.create({ data: { tagName: name, createdById: createdById ?? null } })
  } catch (e) {
    if (isUnique(e)) return prisma.patchTag.findUniqueOrThrow({ where: { tagName: name } })
    throw e
  }
}

export async function listTags(): Promise<PatchTagItem[]> {
  return (await prisma.patchTag.findMany({ orderBy: [{ tagName: 'asc' }] })).map(t => ({ id: t.id, tagName: t.tagName }))
}

export const tagAddSchema = z.object({ tagName: z.string().trim().min(1, '标签名称不能为空').max(PATCH_LIBRARY_LIMITS.tagNameMax, `标签名称不能超过 ${PATCH_LIBRARY_LIMITS.tagNameMax} 个字`) })

export async function addTag(user: SessionUser, name: string): Promise<PatchTagItem> {
  const t = await upsertTag(name, user.id)
  return { id: t.id, tagName: t.tagName }
}

export async function deleteTag(user: SessionUser, id: number) {
  const t = await prisma.patchTag.findUnique({ where: { id } })
  if (!t) return notFound('标签不存在')
  if (!isAdmin(user) && t.createdById !== user.id) bad('只能删除本人创建的标签', 403)
  await prisma.patchTag.delete({ where: { id } })
  return { ok: true }
}

// ------------------------------------------------------------------ 创建 / 编辑 / 删除

const usageLevels = USAGE_LEVELS.map(u => u.value) as [UsageLevel, ...UsageLevel[]]
const optInt = z.number().int().min(0).max(24 * 3600 * 1000).nullable().optional()

const fieldsShape = {
  prerollName: z.string().trim().min(1, '请填写贴片名称').max(PATCH_LIBRARY_LIMITS.nameMax, `贴片名称不能超过 ${PATCH_LIBRARY_LIMITS.nameMax} 个字`),
  patchContentType: z.number().int().min(1).max(3).nullable().optional(),
  patchStartMs: optInt,
  patchEndMs: optInt,
  videoUrl: z.string().trim().min(1, '请上传贴片视频').max(2048),
  tags: z.array(z.union([z.number().int().positive(), z.string()])).max(20),
  patchCopy: z.string().trim().min(1, '请填写前贴文案').max(PATCH_LIBRARY_LIMITS.copyMax, `前贴文案不能超过 ${PATCH_LIBRARY_LIMITS.copyMax} 个字`),
  usageLevel: z.enum(usageLevels).nullable().optional(),
  usageNotice: z.string().trim().max(PATCH_LIBRARY_LIMITS.usageNoticeMax, `使用须知不能超过 ${PATCH_LIBRARY_LIMITS.usageNoticeMax} 个字`).nullable().optional(),
  productLine: z.enum(PATCH_LIBRARY_PRODUCT_LINES).nullable().optional().or(z.literal('').transform(() => null)),
  languageCode: z.string().trim().max(20).nullable().optional().or(z.literal('').transform(() => null)),
  dramaId: z.number().int().positive().nullable().optional()
}

export const prerollCreateSchema = z.object(fieldsShape)
export const prerollEditSchema = z.object(fieldsShape).partial().extend({ id: z.number().int().positive() })

type CreateInput = z.infer<typeof prerollCreateSchema>

/** 规则：时间范围、使用须知与等级 */
function checkRules(r: { patchStartMs?: number | null; patchEndMs?: number | null; usageLevel?: UsageLevel | null; usageNotice?: string | null }) {
  if (r.patchStartMs != null && r.patchEndMs != null && r.patchEndMs <= r.patchStartMs) bad(PATCH_LIBRARY_MESSAGES.timeRange)
  const meta = USAGE_LEVELS.find(u => u.value === r.usageLevel)
  if (meta?.noticeRequired && !r.usageNotice?.trim()) bad('选择「建议修改」或「必须修改」时必须填写使用须知')
}

async function checkDrama(dramaId: number | null | undefined) {
  if (dramaId && !(await prisma.drama.findUnique({ where: { id: dramaId }, select: { id: true } }))) bad('关联的剧目不存在')
}

async function nextPatchCode(): Promise<string> {
  const prefix = `patch_${cnDate()}_`
  const last = await prisma.materialPreroll.findFirst({ where: { patchCode: { startsWith: prefix } }, orderBy: { patchCode: 'desc' }, select: { patchCode: true } })
  const n = last?.patchCode ? Number(last.patchCode.slice(prefix.length)) + 1 : 1
  return `${prefix}${String(n).padStart(3, '0')}`
}

export async function coverFor(m: MediaFileDto, ownerId: number): Promise<string | null> {
  const meta = m.meta as { coverUrl?: string } | null
  if (meta?.coverUrl) return meta.coverUrl
  const p = keyToPath(m.storageKey)
  if (!p) return null
  try { return (await extractCover(p, { ownerId, meta: { videoId: m.id } })).url } catch { return null }
}

/** 创建；同 fileMd5 + patchType + productLine 已有未删除记录时覆盖更新 */
export async function createPreroll(user: SessionUser, input: CreateInput, extra: { sourceTaskId?: number | null } = {}): Promise<{ id: number; overwritten: boolean }> {
  checkRules(input)
  await checkDrama(input.dramaId)
  const video = await resolveVideo(input.videoUrl)
  const tagIds = await resolveTags(input.tags)
  const productLine = input.productLine ?? null
  const cover = await coverFor(video, user.id)

  const redis = useRedis()
  const lockKey = `agent:aivideo:preroll:save:${video.md5}:1:${productLine ?? 'all'}`
  if (!(await redis.set(lockKey, '1', 'PX', 15_000, 'NX'))) bad('相同视频正在保存中，请稍后重试', 409)
  try {
    const existing = await prisma.materialPreroll.findFirst({ where: { fileMd5: video.md5, patchType: 1, productLine, deletedAt: null } })
    const data = {
      prerollName: input.prerollName, patchCopy: input.patchCopy, usageLevel: input.usageLevel ?? null,
      usageNotice: input.usageLevel && input.usageLevel !== 'ok' ? (input.usageNotice?.trim() || null) : null,
      prerollType: productLine ? 2 : 1, patchContentType: input.patchContentType ?? null, patchStartMs: input.patchStartMs ?? null, patchEndMs: input.patchEndMs ?? null,
      productLine, languageCode: input.languageCode ?? null, dramaId: input.dramaId ?? null,
      videoUrl: video.url, mediaFileId: video.id, coverUrl: cover, videoDuration: video.durationMs ? Math.round(video.durationMs / 10) / 100 : null, videoSize: BigInt(video.sizeBytes),
      ...(extra.sourceTaskId ? { sourceTaskId: extra.sourceTaskId } : {})
    }
    if (existing) {
      if (existing.uploadById !== user.id && !isAdmin(user)) bad(`该视频已在前贴库中（${existing.patchCode ?? existing.id}），不能重复上传`, 409)
      await prisma.$transaction(async tx => {
        await tx.materialPreroll.update({ where: { id: existing.id }, data })
        await tx.materialPrerollTag.deleteMany({ where: { prerollId: existing.id } })
        await tx.materialPrerollTag.createMany({ data: tagIds.map(tagId => ({ prerollId: existing.id, tagId })) })
      })
      return { id: existing.id, overwritten: true }
    }
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        const created = await prisma.$transaction(async tx => {
          const row = await tx.materialPreroll.create({ data: { ...data, fileMd5: video.md5, patchType: 1, patchCode: await nextPatchCode(), uploadBy: user.nickname, uploadById: user.id } })
          await tx.materialPrerollTag.createMany({ data: tagIds.map(tagId => ({ prerollId: row.id, tagId })) })
          return row
        })
        return { id: created.id, overwritten: false }
      } catch (e) {
        if (!isUnique(e) || attempt === 4) throw e
      }
    }
    return bad('创建失败，请重试', 409)
  } finally {
    await redis.del(lockKey).catch(() => {})
  }
}

async function ownPreroll(user: SessionUser, id: number): Promise<MaterialPreroll> {
  const p = await prisma.materialPreroll.findFirst({ where: { id, deletedAt: null } })
  if (!p) return notFound('前贴不存在')
  if (p.uploadById !== user.id && !isAdmin(user)) bad(PATCH_LIBRARY_MESSAGES.notOwner, 403)
  return p
}

export async function editPreroll(user: SessionUser, input: z.infer<typeof prerollEditSchema>): Promise<{ ok: true }> {
  const p = await ownPreroll(user, input.id)
  const merged = {
    patchStartMs: input.patchStartMs !== undefined ? input.patchStartMs : p.patchStartMs,
    patchEndMs: input.patchEndMs !== undefined ? input.patchEndMs : p.patchEndMs,
    usageLevel: input.usageLevel !== undefined ? input.usageLevel : (p.usageLevel as UsageLevel | null),
    usageNotice: input.usageNotice !== undefined ? input.usageNotice : p.usageNotice
  }
  checkRules(merged)
  if (input.dramaId !== undefined) await checkDrama(input.dramaId)
  const tagIds = input.tags ? await resolveTags(input.tags) : null
  const data: Prisma.MaterialPrerollUpdateInput = {}
  if (input.prerollName !== undefined) data.prerollName = input.prerollName
  if (input.patchCopy !== undefined) data.patchCopy = input.patchCopy
  if (input.patchContentType !== undefined) data.patchContentType = input.patchContentType
  if (input.patchStartMs !== undefined) data.patchStartMs = input.patchStartMs
  if (input.patchEndMs !== undefined) data.patchEndMs = input.patchEndMs
  if (input.usageLevel !== undefined || input.usageNotice !== undefined) {
    data.usageLevel = merged.usageLevel ?? null
    data.usageNotice = merged.usageLevel && merged.usageLevel !== 'ok' ? (merged.usageNotice?.trim() || null) : null
  }
  if (input.productLine !== undefined) { data.productLine = input.productLine; data.prerollType = input.productLine ? 2 : 1 }
  if (input.languageCode !== undefined) data.languageCode = input.languageCode
  if (input.dramaId !== undefined) data.drama = input.dramaId ? { connect: { id: input.dramaId } } : { disconnect: true }
  if (input.videoUrl !== undefined && input.videoUrl !== p.videoUrl) {
    const v = await resolveVideo(input.videoUrl)
    const dup = await prisma.materialPreroll.findFirst({ where: { fileMd5: v.md5, patchType: 1, productLine: (input.productLine !== undefined ? input.productLine : p.productLine) ?? null, deletedAt: null, id: { not: p.id } } })
    if (dup) bad(`该视频已在前贴库中（${dup.patchCode ?? dup.id}）`, 409)
    Object.assign(data, { videoUrl: v.url, mediaFile: { connect: { id: v.id } }, fileMd5: v.md5, coverUrl: await coverFor(v, user.id), videoDuration: v.durationMs ? Math.round(v.durationMs / 10) / 100 : null, videoSize: BigInt(v.sizeBytes) })
  }
  await prisma.$transaction(async tx => {
    if (Object.keys(data).length) await tx.materialPreroll.update({ where: { id: p.id }, data })
    if (tagIds) {
      await tx.materialPrerollTag.deleteMany({ where: { prerollId: p.id } })
      await tx.materialPrerollTag.createMany({ data: tagIds.map(tagId => ({ prerollId: p.id, tagId })) })
    }
    if (!Object.keys(data).length && tagIds) await tx.materialPreroll.update({ where: { id: p.id }, data: { updatedAt: new Date() } })
  })
  return { ok: true }
}

export async function deletePreroll(user: SessionUser, id: number) {
  const p = await ownPreroll(user, id)
  const now = new Date()
  await prisma.$transaction([
    prisma.materialPreroll.update({ where: { id: p.id }, data: { deletedAt: now } }),
    prisma.materialPrerollAiVideoGroup.updateMany({ where: { prerollId: p.id, deletedAt: null }, data: { deletedAt: now } }),
    prisma.materialPrerollAiVideo.updateMany({ where: { prerollId: p.id, deletedAt: null }, data: { deletedAt: now } })
  ])
  return { ok: true }
}

// ------------------------------------------------------------------ AI 视频组

export const groupCreateSchema = z.object({
  prerollId: z.number().int().positive(),
  groupName: z.string().trim().max(PATCH_LIBRARY_LIMITS.groupNameMax, `组名不能超过 ${PATCH_LIBRARY_LIMITS.groupNameMax} 个字`).optional(),
  aiPrompt: z.string().trim().max(5000, 'AI 提示词不能超过 5000 个字').optional(),
  videos: z.array(z.object({ videoUrl: z.string().trim().min(1).max(2048), firstFrameUrl: z.string().trim().max(2048).optional() })).min(1, '请至少上传 1 条 AI 视频').max(PATCH_LIBRARY_LIMITS.aiVideosPerUpload, PATCH_LIBRARY_MESSAGES.tooManyVideos)
})
export const groupUpdateSchema = z.object({
  id: z.number().int().positive(),
  groupName: z.string().trim().min(1, '组名不能为空').max(PATCH_LIBRARY_LIMITS.groupNameMax, `组名不能超过 ${PATCH_LIBRARY_LIMITS.groupNameMax} 个字`).optional(),
  aiPrompt: z.string().trim().max(5000, 'AI 提示词不能超过 5000 个字').nullable().optional()
})

export async function createAiVideoGroup(user: SessionUser, input: z.infer<typeof groupCreateSchema>): Promise<{ id: number }> {
  const p = await prisma.materialPreroll.findFirst({ where: { id: input.prerollId, deletedAt: null }, select: { id: true } })
  if (!p) return notFound('前贴不存在')
  const groups = await prisma.materialPrerollAiVideoGroup.count({ where: { prerollId: p.id, deletedAt: null } })
  if (groups >= PATCH_LIBRARY_LIMITS.groupsPerPreroll) bad(PATCH_LIBRARY_MESSAGES.tooManyGroups)
  const videos = await Promise.all(input.videos.map(async (v, i) => ({ v, m: await resolveVideo(v.videoUrl, `第 ${i + 1} 条 AI 视频`) })))
  const created = await prisma.$transaction(async tx => {
    const g = await tx.materialPrerollAiVideoGroup.create({
      data: { prerollId: p.id, groupName: input.groupName || `${user.nickname}-${cnMinute()}`, aiPrompt: input.aiPrompt || null, uploadBy: user.nickname, uploadById: user.id }
    })
    await tx.materialPrerollAiVideo.createMany({
      data: videos.map(({ v, m }, i) => ({
        groupId: g.id, prerollId: p.id, videoUrl: m.url, mediaFileId: m.id, firstFrameUrl: v.firstFrameUrl ?? null,
        videoDuration: m.durationMs ? Math.round(m.durationMs / 10) / 100 : null, videoSize: BigInt(m.sizeBytes), fileMd5: m.md5, sort: i
      }))
    })
    await tx.materialPreroll.update({ where: { id: p.id }, data: { updatedAt: new Date() } })
    return g
  })
  return { id: created.id }
}

export async function listAiVideoGroups(prerollId: number): Promise<PrerollAiVideoGroupItem[]> {
  const rows = await prisma.materialPrerollAiVideoGroup.findMany({ where: { prerollId, deletedAt: null }, include: GROUP_INCLUDE, orderBy: { id: 'asc' } })
  return rows.map(toGroupItem)
}

async function ownGroup(user: SessionUser, id: number) {
  const g = await prisma.materialPrerollAiVideoGroup.findFirst({ where: { id, deletedAt: null } })
  if (!g) return notFound('AI 视频组不存在')
  if (g.uploadById !== user.id && !isAdmin(user)) bad('只能编辑或删除本人上传的 AI 视频', 403)
  return g
}

export async function updateAiVideoGroup(user: SessionUser, input: z.infer<typeof groupUpdateSchema>) {
  const g = await ownGroup(user, input.id)
  await prisma.materialPrerollAiVideoGroup.update({
    where: { id: g.id },
    data: { ...(input.groupName !== undefined ? { groupName: input.groupName } : {}), ...(input.aiPrompt !== undefined ? { aiPrompt: input.aiPrompt || null } : {}) }
  })
  return { ok: true }
}

export async function deleteAiVideoGroup(user: SessionUser, id: number) {
  const g = await ownGroup(user, id)
  const now = new Date()
  await prisma.$transaction([
    prisma.materialPrerollAiVideoGroup.update({ where: { id: g.id }, data: { deletedAt: now } }),
    prisma.materialPrerollAiVideo.updateMany({ where: { groupId: g.id, deletedAt: null }, data: { deletedAt: now } })
  ])
  return { ok: true }
}

export async function deleteAiVideo(user: SessionUser, videoId: number) {
  const v = await prisma.materialPrerollAiVideo.findFirst({ where: { id: videoId, deletedAt: null }, include: { group: true } })
  if (!v) return notFound('AI 视频不存在')
  if (v.group.uploadById !== user.id && !isAdmin(user)) bad('只能编辑或删除本人上传的 AI 视频', 403)
  await prisma.materialPrerollAiVideo.update({ where: { id: v.id }, data: { deletedAt: new Date() } })
  return { ok: true }
}

// ------------------------------------------------------------------ 前贴分析

export const analysisSchema = z.object({
  outputMode: z.enum(['segments', 'merged']).optional().default('segments'),
  startMs: z.number().int().min(0).optional(),
  endMs: z.number().int().min(1).optional(),
  /** 重新分析：忽略已有的同参数任务 */
  force: z.boolean().optional().default(false)
})

/** 单次分析最长 60 秒（Seedance 两段 × 30 秒的量级），更长的截断并标 truncated */
export const ANALYSIS_MAX_MS = 60_000
export const ANALYSIS_MIN_MS = 4_000

const TERMINAL = ['SUCCEEDED', 'PARTIAL_FAILED', 'FAILED', 'TIMEOUT', 'CANCELED', 'SUBMIT_UNKNOWN']

function analysisWindow(p: MaterialPreroll, startMs?: number, endMs?: number) {
  const totalMs = Math.round((p.videoDuration ?? 0) * 1000)
  const start = Math.max(0, startMs ?? p.patchStartMs ?? 0)
  const end = Math.min(totalMs, endMs ?? p.patchEndMs ?? totalMs)
  const effectiveEnd = Math.min(end, start + ANALYSIS_MAX_MS)
  return { start, end, effectiveEnd, truncated: effectiveEnd < end, totalMs }
}

export function toAnalysisTask(t: AiVideoTask, reused = false, queuePosition: number | null = null): PrerollAnalysisTask {
  const p = t.requestParams as unknown as PrerollAnalysisPayload
  const summary = (t.resultSummary ?? {}) as { analysisResult?: PrerollAnalysisResult }
  const status = t.status === 'SUCCEEDED' ? 'SUCCEEDED' : TERMINAL.includes(t.status) ? 'FAILED' : t.status === 'QUEUED' ? 'PENDING' : 'RUNNING'
  return {
    taskId: String(t.id), prerollId: p.prerollId, status, reused, queuePosition: status === 'PENDING' ? queuePosition : null,
    outputMode: p.outputMode, startMs: p.startMs, effectiveEndMs: p.effectiveEndMs, truncated: p.truncated,
    errorMessage: status === 'FAILED' ? (t.errorMessage ?? '分析失败') : null, createTime: t.createdAt.toISOString(), finishTime: t.finishTime ? t.finishTime.toISOString() : null,
    promptVersion: t.promptVersion, actualModel: t.actualModel, result: status === 'SUCCEEDED' ? (summary.analysisResult ?? null) : null
  }
}

async function queuePositionOf(t: AiVideoTask): Promise<number> {
  return (await prisma.aiVideoTask.count({ where: { capabilityType: { in: ['PRE_ROLL_TEXT', 'PREROLL_ANALYSIS'] }, status: { notIn: TERMINAL }, id: { lt: t.id } } })) + 1
}

export async function createPrerollAnalysis(user: SessionUser, prerollId: number, input: z.infer<typeof analysisSchema>): Promise<PrerollAnalysisTask> {
  const p = await prisma.materialPreroll.findFirst({ where: { id: prerollId, deletedAt: null } })
  if (!p) return notFound('前贴不存在')
  const w = analysisWindow(p, input.startMs, input.endMs)
  if (!p.videoDuration || w.effectiveEnd - w.start < ANALYSIS_MIN_MS) bad(`可分析的区间不足 ${ANALYSIS_MIN_MS / 1000} 秒，请检查前贴时长与起止时间`)
  const payload: PrerollAnalysisPayload = { prerollId, outputMode: input.outputMode, startMs: w.start, effectiveEndMs: w.effectiveEnd, truncated: w.truncated }
  const requestHash = sha256(canonicalJson(payload))
  // 同一前贴、同样的区间与模式：复用已有的成功 / 进行中任务（除非要求重新分析）
  if (!input.force) {
    const same = await prisma.aiVideoTask.findFirst({
      where: { capabilityType: 'PREROLL_ANALYSIS', requestHash, status: { notIn: ['FAILED', 'TIMEOUT', 'CANCELED', 'SUBMIT_UNKNOWN', 'PARTIAL_FAILED'] }, requestParams: { path: ['prerollId'], equals: prerollId } },
      orderBy: { id: 'desc' }
    })
    if (same) return toAnalysisTask(same, true, await queuePositionOf(same))
  }
  const now = new Date()
  const task = await prisma.aiVideoTask.create({
    data: {
      userId: user.id, capabilityType: 'PREROLL_ANALYSIS', requestId: `analysis-${prerollId}-${requestHash.slice(0, 12)}-${input.force ? now.getTime() : 'r'}`, requestHash,
      status: 'QUEUED', stage: 'QUEUED', progress: 0, requestParams: payload as unknown as Prisma.InputJsonValue, nextPollTime: now, createdAt: now
    }
  }).catch(async e => {
    if (!isUnique(e)) throw e
    return prisma.aiVideoTask.findFirstOrThrow({ where: { userId: user.id, capabilityType: 'PREROLL_ANALYSIS', requestHash }, orderBy: { id: 'desc' } })
  })
  kickAiVideoWorker()
  return toAnalysisTask(task, false, await queuePositionOf(task))
}

export async function latestPrerollAnalysis(prerollId: number): Promise<PrerollAnalysisLatest> {
  const p = await prisma.materialPreroll.findFirst({ where: { id: prerollId, deletedAt: null } })
  if (!p) return notFound('前贴不存在')
  const w = analysisWindow(p)
  const analyzable = !!p.videoDuration && w.effectiveEnd - w.start >= ANALYSIS_MIN_MS
  const t = await prisma.aiVideoTask.findFirst({ where: { capabilityType: 'PREROLL_ANALYSIS', requestParams: { path: ['prerollId'], equals: prerollId } }, orderBy: { id: 'desc' } })
  return { analyzable, task: t ? toAnalysisTask(t, false, await queuePositionOf(t)) : null }
}

export async function getPrerollAnalysisTask(taskId: number): Promise<PrerollAnalysisTask> {
  const t = await prisma.aiVideoTask.findFirst({ where: { id: taskId, capabilityType: 'PREROLL_ANALYSIS' } })
  if (!t) return notFound('分析任务不存在')
  return toAnalysisTask(t, false, await queuePositionOf(t))
}

// ------------------------------------------------------------------ 保存到前贴库（来自 AI 视频任务）

export const saveToLibrarySchema = z.object({
  taskId: z.string().regex(/^\d{1,10}$/, 'taskId 不合法'),
  prerollName: z.string().trim().min(1, '请填写贴片名称').max(200, '贴片名称不能超过 200 个字'),
  languageCode: z.string().trim().max(20, '语言不能超过 20 个字符').optional().default('en'),
  productLine: z.enum(['shortmax', 'dramarush', 'vibeshort', 'storyreel']).nullable().optional().or(z.literal('').transform(() => null)),
  dramaCode: z.string().trim().max(40).optional()
})

/** 任务必须是本人的、成功的 SEEDANCE_VIDEO；结果视频进前贴库（同文件覆盖更新），记 sourceTaskId 回链 */
export async function saveTaskToLibrary(user: SessionUser, input: z.infer<typeof saveToLibrarySchema>): Promise<SavePreRollToLibraryResult> {
  const task = await prisma.aiVideoTask.findFirst({ where: { id: Number(input.taskId), userId: user.id, capabilityType: { not: 'PREROLL_ANALYSIS' } } })
  if (!task) return notFound()
  if (task.capabilityType !== 'SEEDANCE_VIDEO') bad(AI_VIDEO_MESSAGES.saveNotSeedance, 409)
  if (task.status !== 'SUCCEEDED') bad(AI_VIDEO_MESSAGES.saveNotSucceeded, 409)
  const asset = await prisma.aiVideoAsset.findFirst({ where: { taskId: task.id, assetRole: 'VIDEO_RESULT', direction: 'OUTPUT', deletedAt: null }, orderBy: { id: 'desc' } })
  if (!asset || !asset.durationMs || !asset.mediaFileId) bad('任务结果视频不可用', 409)
  const drama = input.dramaCode ? await prisma.drama.findUnique({ where: { code: input.dramaCode }, select: { id: true } }) : null
  if (input.dramaCode && !drama) bad('关联的剧目不存在')
  const snapshot = task.requestParams as { narrationText?: string } | null
  const r = await createPreroll(user, {
    prerollName: input.prerollName, patchContentType: 1, videoUrl: asset.url, tags: ['AI前贴'],
    patchCopy: (snapshot?.narrationText?.trim() || input.prerollName).slice(0, PATCH_LIBRARY_LIMITS.copyMax),
    productLine: input.productLine ?? null, languageCode: input.languageCode, dramaId: drama?.id ?? null
  }, { sourceTaskId: task.id })
  return { prerollId: String(r.id), taskId: String(task.id), assetId: String(asset.id) }
}
