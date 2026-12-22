/**
 * 任务 → 对外详情（原 AiVideoControllerMapper）：公共字段 + 各能力专属字段，ID 一律字符串。
 */
import type {
  CapabilityType, PreRollTextCandidate, Shot, StoryboardImageCandidate, TaskDetail, TaskHistoryItem, TaskStatus, VolcanoNarrationSegment
} from '#shared/aivideo'
import type { AiVideoAsset, AiVideoTask, AiVideoTaskItem } from '../generated/prisma/client'
import { toAsset } from './assets'

export type TaskWithRelations = AiVideoTask & { items: AiVideoTaskItem[]; assets: AiVideoAsset[] }

export const TASK_INCLUDE = { items: { orderBy: { itemIndex: 'asc' as const } }, assets: { where: { deletedAt: null }, orderBy: { id: 'asc' as const } } }

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null)

export function baseDetail(t: AiVideoTask) {
  const refund: { quotaRefundStatus?: 'REFUNDED' | 'REFUND_PENDING' } = {}
  if (t.quotaRefundStatus === 'REFUNDED' || t.quotaRefundStatus === 'REFUND_PENDING') refund.quotaRefundStatus = t.quotaRefundStatus
  return {
    taskId: String(t.id), capabilityType: t.capabilityType as CapabilityType, status: t.status as TaskStatus, stage: t.stage, progress: t.progress,
    requestId: t.requestId, warnings: (Array.isArray(t.warnings) ? t.warnings : []) as string[], errorCode: t.errorCode, errorMessage: t.errorMessage,
    createTime: t.createdAt.toISOString(), finishTime: iso(t.finishTime),
    ...refund
  }
}

export function toHistoryItem(t: AiVideoTask): TaskHistoryItem {
  return {
    taskId: String(t.id), capabilityType: t.capabilityType as CapabilityType, status: t.status as TaskStatus, stage: t.stage, progress: t.progress, requestId: t.requestId,
    errorCode: t.errorCode, errorMessage: t.errorMessage, createTime: t.createdAt.toISOString(), finishTime: iso(t.finishTime)
  }
}

export function toTaskDetail(t: TaskWithRelations): TaskDetail {
  const base = baseDetail(t)
  const assetOf = (itemId: number | null, role: string) => t.assets.find(a => a.itemId === itemId && a.assetRole === role && a.direction === 'OUTPUT')
  switch (t.capabilityType as CapabilityType) {
    case 'PRE_ROLL_TEXT': {
      const candidates: PreRollTextCandidate[] = t.items.filter(i => i.itemType === 'TEXT_CANDIDATE').map(i => {
        const c = (i.contentJson ?? {}) as { contentText?: string; shots?: Shot[]; narrationText?: string; warnings?: string[] }
        return { itemId: String(i.id), index: i.itemIndex, status: i.status as TaskStatus, contentText: c.contentText, shots: c.shots ?? [], narrationText: c.narrationText, warnings: c.warnings ?? [], errorCode: i.errorCode, errorMessage: i.errorMessage }
      })
      return { ...base, capabilityType: 'PRE_ROLL_TEXT', candidates }
    }
    case 'STORYBOARD_IMAGE': {
      const candidates: StoryboardImageCandidate[] = t.items.filter(i => i.itemType === 'IMAGE_CANDIDATE').map(i => {
        const a = i.status === 'SUCCEEDED' ? assetOf(i.id, 'IMAGE_CANDIDATE') : undefined
        return { itemId: String(i.id), index: i.itemIndex, status: i.status as TaskStatus, ...(a ? { asset: toAsset(a) } : {}), errorCode: i.errorCode, errorMessage: i.errorMessage }
      })
      return { ...base, capabilityType: 'STORYBOARD_IMAGE', candidates }
    }
    case 'SEEDANCE_VIDEO': {
      const a = t.status === 'SUCCEEDED' ? assetOf(null, 'VIDEO_RESULT') : undefined
      return { ...base, capabilityType: 'SEEDANCE_VIDEO', ...(a ? { video: toAsset(a) } : {}) }
    }
    case 'VOLCANO_NARRATION': {
      const segments: VolcanoNarrationSegment[] = t.items.filter(i => i.itemType === 'VIDEO_SEGMENT').map(i => {
        const a = i.status === 'SUCCEEDED' ? assetOf(i.id, 'FINAL_VIDEO') : undefined
        return { itemId: String(i.id), index: i.itemIndex, startMs: i.startMs ?? 0, endMs: i.endMs ?? 0, status: i.status as TaskStatus, ...(a ? { video: toAsset(a) } : {}), errorCode: i.errorCode, errorMessage: i.errorMessage }
      })
      const fin = t.status === 'SUCCEEDED' ? assetOf(null, 'FINAL_VIDEO') ?? (segments.length === 1 ? assetOf(t.items[0]?.id ?? null, 'FINAL_VIDEO') : undefined) : undefined
      return { ...base, capabilityType: 'VOLCANO_NARRATION', segments, ...(fin ? { finalVideo: toAsset(fin) } : {}) }
    }
    case 'TENCENT_NARRATION':
    case 'VOLCANO_SUBTITLE_ERASE': {
      const a = t.status === 'SUCCEEDED' ? assetOf(null, 'FINAL_VIDEO') : undefined
      return { ...base, capabilityType: t.capabilityType as 'TENCENT_NARRATION', ...(a ? { video: toAsset(a) } : {}) }
    }
    default:
      throw createError({ statusCode: 404, statusMessage: 'AI 视频任务不存在或无权访问' })
  }
}
