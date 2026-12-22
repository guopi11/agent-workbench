/**
 * handler 公共操作：状态 CAS 迁移、释放租约、结束任务（失败即退额度）、Attempt 与输出资产登记。
 * 所有更新都是「id + 期望状态」条件更新（TaskStatePolicy），被取消的任务 CAS 失败后 handler 直接停手。
 */
import { QUOTA_ROUTE_OF, TERMINAL_STATUSES, type AssetRole, type CapabilityType, type TaskStatus } from '#shared/aivideo'
import type { AiVideoTask } from '../../generated/prisma/client'
import type { MediaFileDto } from '../../utils/media'
import { registerAsset } from '../assets'
import { refundQuota } from '../quota'

export type TaskRow = AiVideoTask

export const snapshotOf = <T>(t: TaskRow) => t.requestParams as unknown as T

export async function moveTo(t: TaskRow, from: TaskStatus | TaskStatus[], to: TaskStatus, data: { stage?: string; progress?: number; [k: string]: unknown } = {}): Promise<boolean> {
  const froms = Array.isArray(from) ? from : [from]
  const r = await prisma.aiVideoTask.updateMany({ where: { id: t.id, status: { in: froms } }, data: { status: to, ...data } as never })
  if (r.count) {
    t.status = to
    if (data.stage !== undefined) t.stage = data.stage
    if (data.progress !== undefined) t.progress = data.progress
  }
  return r.count > 0
}

/** 只更新阶段 / 进度（状态不变时） */
export async function setStage(t: TaskRow, stage: string, progress: number) {
  const r = await prisma.aiVideoTask.updateMany({ where: { id: t.id, status: t.status }, data: { stage, progress } })
  if (r.count) { t.stage = stage; t.progress = progress }
  return r.count > 0
}

/** 处理完一轮：清租约并约定下次轮询时间 */
export async function release(taskId: number, delayMs: number) {
  await prisma.aiVideoTask.update({ where: { id: taskId }, data: { processingUntil: null, nextPollTime: new Date(Date.now() + Math.max(0, delayMs)) } }).catch(() => {})
}

export async function isCanceled(taskId: number) {
  const t = await prisma.aiVideoTask.findUnique({ where: { id: taskId }, select: { status: true } })
  return !t || t.status === 'CANCELED'
}

/** 进入终态；FAILED / TIMEOUT / SUBMIT_UNKNOWN 立即退额度（修原版「只在查询时退」） */
export async function finish(t: TaskRow, status: TaskStatus, data: { errorCode?: string | null; errorMessage?: string | null; warnings?: string[]; resultSummary?: unknown; actualModel?: string | null } = {}, from?: TaskStatus | TaskStatus[]): Promise<boolean> {
  const now = new Date()
  const ok = await moveTo(t, from ?? (t.status as TaskStatus), status, {
    stage: status === 'SUCCEEDED' ? 'COMPLETED' : t.stage ?? undefined, progress: status === 'SUCCEEDED' ? 100 : t.progress, finishTime: now,
    errorCode: data.errorCode ?? null, errorMessage: data.errorMessage ?? null,
    ...(data.warnings ? { warnings: data.warnings } : {}), ...(data.resultSummary !== undefined ? { resultSummary: data.resultSummary } : {}), ...(data.actualModel ? { actualModel: data.actualModel } : {}),
    processingUntil: null
  })
  if (ok) await refundIfFailed(t)
  return ok
}

export async function refundIfFailed(t: TaskRow) {
  const route = QUOTA_ROUTE_OF[t.capabilityType as CapabilityType]
  if (!route || !['FAILED', 'TIMEOUT', 'SUBMIT_UNKNOWN'].includes(t.status)) return
  const r = await refundQuota(t.userId, route, t.requestId)
  await prisma.aiVideoTask.update({ where: { id: t.id }, data: { quotaRefundStatus: r } }).catch(() => {})
}

export const isTerminal = (s: string) => TERMINAL_STATUSES.includes(s as TaskStatus)

export async function createAttempt(t: TaskRow, o: { itemId?: number | null; operation: string; attemptNo: number; intent: string; provider?: 'MOCK_MEDIA' | 'QWEN_LOCAL'; requestSummary?: unknown; dueInMs?: number; providerTaskId?: string }) {
  const now = new Date()
  return prisma.aiVideoProviderAttempt.upsert({
    where: { submitIntentKey: o.intent },
    create: {
      taskId: t.id, itemId: o.itemId ?? null, provider: o.provider ?? 'MOCK_MEDIA', operation: o.operation, attemptNo: o.attemptNo, callMode: o.provider === 'QWEN_LOCAL' ? 'CLIENT_ASYNC' : 'ASYNC',
      submitIntentKey: o.intent, providerTaskId: o.providerTaskId ?? null, status: o.dueInMs !== undefined ? 'PROCESSING' : 'SUBMITTING', requestSummary: (o.requestSummary ?? undefined) as never,
      submitTime: now, dueAt: o.dueInMs !== undefined ? new Date(now.getTime() + o.dueInMs) : null
    },
    update: {}
  })
}

export async function saveOutput(t: TaskRow, m: MediaFileDto, role: AssetRole, itemId: number | null = null) {
  return registerAsset(m, { userId: t.userId, role, direction: 'OUTPUT', taskId: t.id, itemId })
}

/** 解析出的本地路径（本站 /media/ 或 http://localhost/media/）；外部地址返回 null */
export function localPathOf(url: string | null | undefined) {
  return url ? resolveMediaPath(url) : null
}

/** 把一段解说词按句子切开 */
export function splitSentences(text: string, max = 12): string[] {
  return text.split(/(?<=[.!?。！？])\s*|\n+/).map(s => s.trim()).filter(s => s.length >= 2).slice(0, max)
}
