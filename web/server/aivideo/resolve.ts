/**
 * 创建时把引用解析并冻结成不可变快照（原 SeedanceVideoTaskCreator.resolve 等）：
 * - 上游分镜候选 → 其 IMAGE_CANDIDATE 资产 ID（另保留 sourceImageTaskId / sourceImageItemId 回链，原版丢弃，见 §9 第 13 条）
 * - 虚拟人像 → virtualPortraitId + providerAssetId（写使用记录，删除保护）
 * - assetId → 本人已验证资产；URL 原样
 */
import { AI_VIDEO_MESSAGES, SEEDANCE_LIMITS } from '#shared/aivideo'
import { bad, parseId } from './common'
import type { MediaInputPayload, SeedancePayload } from './schemas'

export interface ResolvedRef {
  assetId?: string
  url: string
  mediaType: 'IMAGE' | 'VIDEO'
  virtualPortraitId?: string
  providerAssetId?: string
  sourceImageTaskId?: string
  sourceImageItemId?: string
  durationMs?: number | null
  description: string | null
}

export interface ResolvedMediaInput { assetId?: string; url: string; durationMs: number | null; width: number | null; height: number | null; sizeBytes: number | null; localMediaId: string | null }

const ASSET_INVALID = '资产不存在、未验证或不属于当前用户'
const ASSET_TYPE = '资产媒体类型不匹配'

async function ownAsset(userId: number, assetId: string) {
  const id = parseId(assetId)
  const a = id ? await prisma.aiVideoAsset.findFirst({ where: { id, userId, status: 'VERIFIED', deletedAt: null } }) : null
  if (!a) bad(ASSET_INVALID)
  return a
}

/** 解析 Seedance 参考媒体；返回快照与需要写使用记录的人像 ID */
export async function resolveSeedanceRefs(userId: number, p: SeedancePayload) {
  const portraitIds = new Set<number>()
  const loadPortrait = async (idStr: string, type: 'Image' | 'Video') => {
    const id = parseId(idStr)
    const vp = id ? await prisma.aiVideoVirtualPortrait.findFirst({ where: { id, userId, deletedAt: null } }) : null
    if (!vp) bad('虚拟人像不存在或无权访问')
    if (vp.status !== 'ACTIVE') bad('虚拟人像素材尚未可用')
    if (vp.assetType !== type) bad(ASSET_TYPE)
    if (!vp.providerAssetId) bad('虚拟人像素材已失效，请刷新素材列表后重试')
    portraitIds.add(vp.id)
    return vp
  }
  const images: ResolvedRef[] = []
  for (const r of p.referenceImages) {
    if (r.kind === 'asset') {
      const a = await ownAsset(userId, r.assetId)
      if (a.mediaType !== 'IMAGE') bad(ASSET_TYPE)
      images.push({ assetId: String(a.id), url: a.url, mediaType: 'IMAGE', description: r.description })
    } else if (r.kind === 'url') {
      images.push({ url: r.url, mediaType: 'IMAGE', description: r.description })
    } else if (r.kind === 'storyboard') {
      const taskId = parseId(r.sourceImageTaskId)
      const itemId = parseId(r.sourceImageItemId)
      const task = taskId ? await prisma.aiVideoTask.findFirst({ where: { id: taskId, userId, capabilityType: 'STORYBOARD_IMAGE' } }) : null
      const item = task && itemId ? await prisma.aiVideoTaskItem.findFirst({ where: { id: itemId, taskId: task.id, itemType: 'IMAGE_CANDIDATE', status: 'SUCCEEDED' } }) : null
      const asset = item ? await prisma.aiVideoAsset.findFirst({ where: { taskId: task!.id, itemId: item.id, assetRole: 'IMAGE_CANDIDATE', deletedAt: null } }) : null
      if (!asset) bad(AI_VIDEO_MESSAGES.upstreamImage)
      images.push({ assetId: String(asset.id), url: asset.url, mediaType: 'IMAGE', sourceImageTaskId: String(task!.id), sourceImageItemId: String(item!.id), description: r.description })
    } else {
      const vp = await loadPortrait(r.virtualPortraitId, 'Image')
      images.push({ virtualPortraitId: String(vp.id), providerAssetId: vp.providerAssetId!, url: vp.previewUrl, mediaType: 'IMAGE', description: r.description })
    }
  }
  const videos: ResolvedRef[] = []
  let knownMs = 0
  for (const r of p.referenceVideos) {
    if (r.kind === 'asset') {
      const a = await ownAsset(userId, r.assetId)
      if (a.mediaType !== 'VIDEO' || !['mp4', 'mov'].includes(a.format.toLowerCase()) || !a.durationMs) bad(ASSET_TYPE)
      knownMs += a.durationMs
      videos.push({ assetId: String(a.id), url: a.url, mediaType: 'VIDEO', durationMs: a.durationMs, description: r.description })
    } else if (r.kind === 'url') {
      videos.push({ url: r.url, mediaType: 'VIDEO', durationMs: null, description: r.description })
    } else {
      const vp = await loadPortrait(r.virtualPortraitId, 'Video')
      if (vp.durationMs === null) bad('部分人像视频时长待确认，请刷新素材后重试')
      knownMs += vp.durationMs
      videos.push({ virtualPortraitId: String(vp.id), providerAssetId: vp.providerAssetId!, url: vp.previewUrl, mediaType: 'VIDEO', durationMs: vp.durationMs, description: r.description })
    }
  }
  if (knownMs > SEEDANCE_LIMITS.maxReferenceVideoTotalMs) bad(AI_VIDEO_MESSAGES.refVideoDuration)
  return { images, videos, portraitIds: [...portraitIds] }
}

/** 解析视频输入（解说 / 擦字幕）：assetId 必须是本人视频资产；本站 /media/ 地址从 MediaFile 取时长 */
export async function resolveMediaInput(userId: number, m: MediaInputPayload): Promise<ResolvedMediaInput> {
  if ('assetId' in m) {
    const a = await ownAsset(userId, m.assetId)
    if (a.mediaType !== 'VIDEO') bad(ASSET_TYPE)
    return { assetId: String(a.id), url: a.url, durationMs: a.durationMs, width: a.width, height: a.height, sizeBytes: a.sizeBytes === null ? null : Number(a.sizeBytes), localMediaId: a.mediaFileId }
  }
  const local = isLocalMediaUrl(m.url) ? await findMedia(m.url) : null
  return { url: m.url, durationMs: local?.durationMs ?? null, width: local?.width ?? null, height: local?.height ?? null, sizeBytes: local?.sizeBytes ?? null, localMediaId: local?.id ?? null }
}
