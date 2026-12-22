/**
 * 虚拟人像（mock 登记，原 AiVideoVirtualPortraitServiceImpl）：
 * 上传 → CREATING →（worker）PROCESSING → 3~7 秒后 ACTIVE；名称含「失败测试」→ FAILED（SEEDANCE_ASSET_CREATE_FAILED）；
 * 图片宽高比不在 0.4～2.5 → FAILED（UPLOAD_ERROR，与供应商同样的英文信息，前端按原版映射成中文）。
 * 删除：仅 ACTIVE / FAILED / DELETE_FAILED；有未结束任务引用 → 拒绝（删除保护）；否则软删。
 */
import { randomUUID } from 'node:crypto'
import type { H3Event } from 'h3'
import { MOCK_FAIL_KEYWORD, VIRTUAL_PORTRAIT_DELETABLE, VIRTUAL_PORTRAIT_LIMITS, type VirtualPortrait, type VirtualPortraitListResult, type VirtualPortraitStatus } from '#shared/aivideo'
import type { AiVideoVirtualPortrait } from '../generated/prisma/client'
import { discardMedia, parseUpload, registerAsset } from './assets'
import { bad, isHttpsUrl, mockDuration, parseId } from './common'
import { NON_TERMINAL } from './types'

const STATUSES: VirtualPortraitStatus[] = ['CREATING', 'CREATE_UNKNOWN', 'PROCESSING', 'ACTIVE', 'FAILED', 'DELETING', 'DELETE_UNKNOWN', 'DELETE_FAILED']

export function toPortrait(p: AiVideoVirtualPortrait): VirtualPortrait {
  return {
    id: String(p.id), name: p.name, sourceAssetId: String(p.sourceAssetId ?? ''), assetType: p.assetType as 'Image' | 'Video', durationMs: p.durationMs,
    previewUrl: p.previewUrl, coverUrl: p.coverUrl, status: p.status as VirtualPortraitStatus, errorCode: p.errorCode, errorMessage: p.errorMessage,
    createTime: p.createdAt.getTime(), updateTime: p.updatedAt.getTime()
  }
}

const IMAGE_EXTS = VIRTUAL_PORTRAIT_LIMITS.imageExts as readonly string[]
const VIDEO_EXTS = VIRTUAL_PORTRAIT_LIMITS.videoExts as readonly string[]

function readName(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null
  if (typeof raw !== 'string') bad('name 必须是 UTF-8 文本')
  const n = raw.trim()
  if (!n) return null
  if (n.length > VIRTUAL_PORTRAIT_LIMITS.nameMax) bad('虚拟人像名称不能超过 128 字符')
  return n
}

/** multipart file（或 JSON / 表单字段 sourceUrl）+ name */
export async function uploadPortrait(event: H3Event, userId: number): Promise<VirtualPortrait> {
  const ct = (getRequestHeader(event, 'content-type') ?? '').toLowerCase()
  let name: string | null
  let sourceUrl: string | null = null
  let media = null as Awaited<ReturnType<typeof parseUpload>>['media']
  if (ct.startsWith('multipart/form-data')) {
    const max = VIRTUAL_PORTRAIT_LIMITS.maxBytes
    const allowed = Object.fromEntries([...IMAGE_EXTS, ...VIDEO_EXTS].map(e => [e, max]))
    const r = await parseUpload(event, {
      ownerId: userId, allowed, typeError: '仅支持 JPG、PNG、WebP、GIF 或 BMP 图片，或 MP4、MOV 视频', sizeError: () => '虚拟人像素材不能超过 100 MiB',
      kindOverride: { bmp: { kind: 'image', mime: 'image/bmp' } }
    })
    media = r.media
    name = readName(r.fields.name)
    sourceUrl = r.fields.sourceUrl?.trim() || null
  } else {
    const body = (await readBody(event).catch(() => null)) as Record<string, unknown> | null
    name = readName(body?.name)
    sourceUrl = typeof body?.sourceUrl === 'string' ? body.sourceUrl.trim() || null : null
  }
  if (!!media === !!sourceUrl) {
    if (media) await discardMedia(media)
    bad('file 与 sourceUrl 必须提供且只能提供一个')
  }
  const now = new Date()
  if (media) {
    const isVideo = media.kind === 'video'
    if (isVideo && (media.durationMs ?? 0) > VIRTUAL_PORTRAIT_LIMITS.videoMaxSeconds * 1000) {
      await discardMedia(media)
      bad('虚拟人像视频时长不能超过 15 秒')
    }
    if (media.kind !== 'video' && media.kind !== 'image') { await discardMedia(media); bad('媒体类型不匹配') }
    const asset = await registerAsset(media, { userId, role: isVideo ? 'INPUT' : 'REFERENCE_IMAGE', direction: 'INPUT' })
    let cover: string | null = media.kind === 'image' ? media.url : null
    if (isVideo) cover = await extractCover(media.url, { ownerId: userId, meta: { videoId: media.id } }).then(c => c.url).catch(() => null)
    const p = await prisma.aiVideoVirtualPortrait.create({
      data: {
        userId, sourceAssetId: asset.id, name, assetType: isVideo ? 'Video' : 'Image', status: 'CREATING', durationMs: isVideo ? media.durationMs : null,
        width: media.width, height: media.height, previewUrl: media.url, coverUrl: cover, nextPollTime: now
      }
    })
    return toPortrait(p)
  }
  // sourceUrl：本站 /media/ 地址直接引用；外部 HTTPS 地址只登记（mock 不下载，视频时长未知 → 「时长待确认」）
  const url = sourceUrl!
  if (url.length > VIRTUAL_PORTRAIT_LIMITS.sourceUrlMax) bad('sourceUrl 长度不能超过 4096')
  const local = isLocalMediaUrl(url) ? await findMedia(url) : null
  if (!local && !isHttpsUrl(url)) bad('虚拟人像素材地址必须是有效的 HTTPS URL，且不能包含用户信息或片段')
  const ext = extOf(url)
  const isVideo = local ? local.kind === 'video' : VIDEO_EXTS.includes(ext)
  if (!local && !isVideo && !IMAGE_EXTS.includes(ext)) bad('媒体类型不匹配')
  if (local && isVideo && (local.durationMs ?? 0) > VIRTUAL_PORTRAIT_LIMITS.videoMaxSeconds * 1000) bad('虚拟人像视频时长不能超过 15 秒')
  const asset = local
    ? await registerAsset(local, { userId, role: isVideo ? 'INPUT' : 'REFERENCE_IMAGE', direction: 'INPUT' })
    : await prisma.aiVideoAsset.create({ data: { userId, direction: 'INPUT', assetRole: isVideo ? 'INPUT' : 'REFERENCE_IMAGE', storageType: 'URL', url, mediaType: isVideo ? 'VIDEO' : 'IMAGE', format: ext || 'unknown' } })
  const p = await prisma.aiVideoVirtualPortrait.create({
    data: {
      userId, sourceAssetId: asset.id, sourceUrl: url, name, assetType: isVideo ? 'Video' : 'Image', status: 'CREATING', durationMs: isVideo ? local?.durationMs ?? null : null,
      width: local?.width ?? null, height: local?.height ?? null, previewUrl: local?.url ?? url, coverUrl: isVideo ? null : (local?.url ?? url), nextPollTime: now
    }
  })
  return toPortrait(p)
}

export async function listPortraits(userId: number, q: Record<string, unknown>): Promise<VirtualPortraitListResult> {
  const pageNo = q.pageNo === undefined || q.pageNo === '' ? 1 : Number(q.pageNo)
  const pageSize = q.pageSize === undefined || q.pageSize === '' ? VIRTUAL_PORTRAIT_LIMITS.pageSizeDefault : Number(q.pageSize)
  if (!Number.isInteger(pageNo) || pageNo < 1 || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > VIRTUAL_PORTRAIT_LIMITS.pageSizeMax) bad('分页条件不合法')
  const status = q.status ? String(q.status) : undefined
  if (status && !STATUSES.includes(status as VirtualPortraitStatus)) bad('虚拟人像状态不合法')
  const assetType = q.assetType ? String(q.assetType) : undefined
  if (assetType && assetType !== 'Image' && assetType !== 'Video') bad('虚拟人像类型不合法')
  const where = { userId, deletedAt: null, ...(status ? { status } : {}), ...(assetType ? { assetType } : {}) }
  const [rows, total] = await Promise.all([
    prisma.aiVideoVirtualPortrait.findMany({ where, orderBy: { id: 'desc' }, skip: (pageNo - 1) * pageSize, take: pageSize }),
    prisma.aiVideoVirtualPortrait.count({ where })
  ])
  return { items: rows.map(toPortrait), total }
}

async function loadOwn(userId: number, idRaw: unknown) {
  const id = parseId(idRaw)
  if (!id) bad('虚拟人像 ID 不合法')
  const p = await prisma.aiVideoVirtualPortrait.findFirst({ where: { id, userId, deletedAt: null } })
  if (!p) bad('虚拟人像不存在或无权访问', 404)
  return p
}

export async function getPortrait(userId: number, idRaw: unknown) {
  return toPortrait(await loadOwn(userId, idRaw))
}

export async function deletePortrait(userId: number, idRaw: unknown): Promise<true> {
  const p = await loadOwn(userId, idRaw)
  if (!VIRTUAL_PORTRAIT_DELETABLE.includes(p.status as VirtualPortraitStatus)) bad('虚拟人像当前状态不允许删除，请稍后重试', 409)
  const inUse = await prisma.aiVideoVirtualPortraitUsage.count({ where: { portraitId: p.id, task: { status: { in: [...NON_TERMINAL] } } } })
  if (inUse) bad('虚拟人像正在被任务使用，任务结束后才能删除', 409)
  const r = await prisma.aiVideoVirtualPortrait.updateMany({ where: { id: p.id, status: p.status, deletedAt: null }, data: { status: 'DELETING', deletedAt: new Date() } })
  if (!r.count) bad('虚拟人像状态已变化，请刷新后重试', 409)
  return true
}

/** worker：推进 CREATING → PROCESSING → ACTIVE / FAILED */
export async function tickPortraits() {
  const now = new Date()
  const rows = await prisma.aiVideoVirtualPortrait.findMany({ where: { status: { in: ['CREATING', 'PROCESSING'] }, deletedAt: null, nextPollTime: { lte: now } }, take: 20 })
  for (const p of rows) {
    if (p.status === 'CREATING') {
      await prisma.aiVideoVirtualPortrait.updateMany({
        where: { id: p.id, status: 'CREATING' },
        data: { status: 'PROCESSING', provider: 'MOCK_MEDIA', providerGroupId: 'mock-group-default', providerAssetId: `asset-mock-${randomUUID()}`, pollCount: { increment: 1 }, nextPollTime: new Date(now.getTime() + mockDuration(`vp-${p.id}`, [3000, 7000])) }
      })
      continue
    }
    const ratio = p.width && p.height ? p.width / p.height : null
    let fail: { code: string; message: string } | null = null
    if ((p.name ?? '').includes(MOCK_FAIL_KEYWORD)) fail = { code: 'SEEDANCE_ASSET_CREATE_FAILED', message: '模拟失败：名称包含「失败测试」' }
    else if (p.assetType === 'Image' && ratio !== null && (ratio < VIRTUAL_PORTRAIT_LIMITS.aspectRatioMin || ratio > VIRTUAL_PORTRAIT_LIMITS.aspectRatioMax)) fail = { code: 'UPLOAD_ERROR', message: 'Aspect ratio must be between 0.4 and 2.5.' }
    await prisma.aiVideoVirtualPortrait.updateMany({
      where: { id: p.id, status: 'PROCESSING' },
      data: fail ? { status: 'FAILED', errorCode: fail.code, errorMessage: fail.message, nextPollTime: null } : { status: 'ACTIVE', nextPollTime: null, pollCount: { increment: 1 } }
    })
  }
}
