/**
 * AI 视频任务服务（原 AiVideoTaskServiceImpl + manager 转发层合并）：
 * 创建（requestId 幂等 + requestHash）、详情（owner 隔离）、历史（游标分页）、取消（分阶段规则 + 额度）、候选 / 分片重试。
 * 创建只落库返回 { taskId, status: 'QUEUED' }，生成由 worker 推进（创建成功后立即派发一次）。
 */
import {
  AI_VIDEO_MESSAGES, HISTORY_LIMITS, QUOTA_ROUTE_OF, TERMINAL_STATUSES, type CancelTaskResult, type CapabilityType, type CreateTaskResult,
  type ProviderCancelStatus, type RetryTaskItemResult, type SubmissionState, type TaskDetail, type TaskHistoryResult, type TaskStatus
} from '#shared/aivideo'
import type { AiVideoTask } from '../generated/prisma/client'
import { bad, canonicalJson, notFound, parseId, sha256 } from './common'
import { TASK_INCLUDE, toHistoryItem, toTaskDetail } from './mapper'
import { confirmQuota, refundQuota, reserveQuota } from './quota'
import { resolveMediaInput, resolveSeedanceRefs } from './resolve'
import {
  readRequestId, requireBody, validatePreRollText, validateSeedance, validateStoryboard, validateSubtitleErase, validateTencent, validateVolcano
} from './schemas'
import type { ExtCapabilityType } from './types'
import { kickAiVideoWorker } from './worker-kick'

const isUniqueViolation = (e: unknown) => (e as { code?: string })?.code === 'P2002'

interface Prepared {
  /** 进 hash 的规范化请求 */
  hashPayload: unknown
  /** 解析后的不可变快照（写 requestParams） */
  snapshot: () => Promise<Record<string, unknown>>
  requestModel?: string | null
  portraitIds?: () => number[]
}

async function prepare(userId: number, capability: ExtCapabilityType, body: Record<string, unknown>): Promise<Prepared> {
  switch (capability) {
    case 'PRE_ROLL_TEXT': {
      const p = validatePreRollText(body)
      return { hashPayload: p, snapshot: async () => ({ ...p }), requestModel: p.model }
    }
    case 'STORYBOARD_IMAGE': {
      const p = validateStoryboard(body)
      return { hashPayload: p, snapshot: async () => ({ ...p }), requestModel: 'gpt-image-2' }
    }
    case 'SEEDANCE_VIDEO': {
      const p = validateSeedance(body)
      let portraits: number[] = []
      return {
        hashPayload: p, requestModel: p.model,
        snapshot: async () => {
          const r = await resolveSeedanceRefs(userId, p)
          portraits = r.portraitIds
          const { referenceImages: _i, referenceVideos: _v, ...rest } = p
          return { ...rest, referenceImages: r.images, referenceVideos: r.videos }
        },
        portraitIds: () => portraits
      }
    }
    case 'VOLCANO_NARRATION': {
      const { payload, probedDurationMs } = validateVolcano(body)
      return { hashPayload: payload, snapshot: async () => ({ ...payload, input: await resolveMediaInput(userId, payload.mediaInput), probedDurationMs }) }
    }
    case 'TENCENT_NARRATION': {
      const p = validateTencent(body)
      return {
        hashPayload: p,
        snapshot: async () => ({ ...p, inputs: await Promise.all(p.mediaInputs.map(m => resolveMediaInput(userId, m))) })
      }
    }
    case 'VOLCANO_SUBTITLE_ERASE': {
      const p = validateSubtitleErase(body)
      return { hashPayload: p, snapshot: async () => ({ ...p, input: await resolveMediaInput(userId, p.mediaInput) }) }
    }
    default:
      bad('能力类型不合法')
  }
}

/** 创建任务（幂等） */
export async function createAiVideoTask(userId: number, capability: ExtCapabilityType, rawBody: unknown, extraSnapshot: Record<string, unknown> = {}): Promise<CreateTaskResult> {
  const body = requireBody(rawBody)
  const requestId = readRequestId(body)
  const prepared = await prepare(userId, capability, body)
  const requestHash = sha256(canonicalJson(prepared.hashPayload))

  const same = async () => {
    const t = await prisma.aiVideoTask.findUnique({ where: { userId_capabilityType_requestId: { userId, capabilityType: capability, requestId } } })
    if (!t) return null
    if (t.requestHash !== requestHash) bad(AI_VIDEO_MESSAGES.requestConflict, 409)
    return { taskId: String(t.id), status: t.status as TaskStatus }
  }
  const existing = await same()
  if (existing) return existing

  // 创建锁（原 Redisson 锁）：同一请求并发创建时只放行一个
  const redis = useRedis()
  const lockKey = `agent:aivideo:create:${capability}:${userId}:${requestId}`
  const locked = await redis.set(lockKey, '1', 'PX', 10_000, 'NX')
  if (!locked) {
    await new Promise(r => setTimeout(r, 300))
    const again = await same()
    if (again) return again
    bad(AI_VIDEO_MESSAGES.creating, 409)
  }
  try {
    const again = await same()
    if (again) return again
    const snapshot = { ...(await prepared.snapshot()), ...extraSnapshot }
    const route = QUOTA_ROUTE_OF[capability as CapabilityType]
    const reservation = route ? await reserveQuota(userId, route, requestId, requestHash) : null
    let task: AiVideoTask
    try {
      const now = new Date()
      task = await prisma.aiVideoTask.create({
        data: {
          userId, capabilityType: capability, requestId, requestHash, status: 'QUEUED', stage: 'QUEUED', progress: 0, requestParams: snapshot as never,
          requestModel: prepared.requestModel ?? null, nextPollTime: now, createdAt: now
        }
      })
    } catch (e) {
      if (route && reservation?.reserved) await refundQuota(userId, route, requestId)
      if (isUniqueViolation(e)) {
        const dup = await same()
        if (dup) return dup
      }
      throw e
    }
    if (route && reservation?.reserved) await confirmQuota(userId, route, requestId)
    const portraitIds = prepared.portraitIds?.() ?? []
    if (portraitIds.length) {
      await prisma.aiVideoVirtualPortraitUsage.createMany({ data: portraitIds.map(portraitId => ({ portraitId, taskId: task.id, userId })), skipDuplicates: true })
    }
    kickAiVideoWorker()
    return { taskId: String(task.id), status: 'QUEUED' }
  } finally {
    await redis.del(lockKey).catch(() => {})
  }
}

// ------------------------------------------------------------------ 查询

export async function loadOwnTask(userId: number, taskIdRaw: unknown, capability?: ExtCapabilityType) {
  const id = parseId(taskIdRaw)
  if (!id) notFound()
  const t = await prisma.aiVideoTask.findFirst({ where: { id, userId, ...(capability ? { capabilityType: capability } : {}) }, include: TASK_INCLUDE })
  if (!t || (!capability && t.capabilityType === 'PREROLL_ANALYSIS')) notFound()
  return t
}

/** 失败任务退额度（幂等）；worker 在任务结束时已经调用，这里是查询路径上的兜底 */
export async function ensureQuotaRefund(t: AiVideoTask): Promise<AiVideoTask> {
  const route = QUOTA_ROUTE_OF[t.capabilityType as CapabilityType]
  if (!route || !['FAILED', 'TIMEOUT', 'SUBMIT_UNKNOWN'].includes(t.status) || t.quotaRefundStatus === 'REFUNDED') return t
  const r = await refundQuota(t.userId, route, t.requestId)
  await prisma.aiVideoTask.update({ where: { id: t.id }, data: { quotaRefundStatus: r } })
  return { ...t, quotaRefundStatus: r }
}

export async function getTaskDetail(userId: number, taskIdRaw: unknown, capability?: CapabilityType): Promise<TaskDetail> {
  const t = await loadOwnTask(userId, taskIdRaw, capability)
  const refunded = await ensureQuotaRefund(t)
  return toTaskDetail({ ...t, quotaRefundStatus: refunded.quotaRefundStatus })
}

/** 解析本地 ISO（yyyy-MM-ddTHH:mm:ss，按 UTC+8）或带时区的 ISO */
function parseLocalIso(v: unknown, field: string): Date | null {
  if (v === undefined || v === null || v === '') return null
  if (typeof v !== 'string') bad(`${field} 格式不正确`)
  const s = /[zZ]|[+-]\d{2}:?\d{2}$/.test(v) ? v : `${v}+08:00`
  const d = new Date(s)
  if (Number.isNaN(d.getTime())) bad(`${field} 格式不正确`)
  return d
}

const CAPS: CapabilityType[] = ['PRE_ROLL_TEXT', 'STORYBOARD_IMAGE', 'SEEDANCE_VIDEO', 'VOLCANO_NARRATION', 'TENCENT_NARRATION', 'VOLCANO_SUBTITLE_ERASE']
const STATUSES: TaskStatus[] = ['QUEUED', 'PREPARING', 'SUBMITTING', 'PROVIDER_PROCESSING', 'TRANSFERRING', 'ASSEMBLING', ...TERMINAL_STATUSES]

/** 历史：id 倒序游标分页（id < cursor），查 pageSize + 1 判断 hasMore；默认最近 3 个月；不返回 total */
export async function listHistory(userId: number, q: Record<string, unknown>): Promise<TaskHistoryResult> {
  const capabilityType = q.capabilityType ? String(q.capabilityType) : undefined
  if (capabilityType && !CAPS.includes(capabilityType as CapabilityType)) bad('capabilityType 不合法')
  const status = q.status ? String(q.status) : undefined
  if (status && !STATUSES.includes(status as TaskStatus)) bad('status 不合法')
  let start = parseLocalIso(q.startTime, 'startTime')
  const end = parseLocalIso(q.endTime, 'endTime')
  if (start && end && start > end) bad(AI_VIDEO_MESSAGES.timeRange)
  if (!start) {
    start = new Date()
    start.setMonth(start.getMonth() - HISTORY_LIMITS.defaultMonths)
  }
  let cursor: number | null = null
  if (q.cursor !== undefined && q.cursor !== '') {
    cursor = parseId(q.cursor)
    if (!cursor) bad(AI_VIDEO_MESSAGES.cursor)
  }
  let pageSize: number = HISTORY_LIMITS.defaultPageSize
  if (q.pageSize !== undefined && q.pageSize !== '') {
    pageSize = Number(q.pageSize)
    if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > HISTORY_LIMITS.maxPageSize) bad(AI_VIDEO_MESSAGES.cursor)
  }
  const rows = await prisma.aiVideoTask.findMany({
    where: {
      userId, capabilityType: capabilityType ?? { in: CAPS }, ...(status ? { status } : {}),
      createdAt: { gte: start, ...(end ? { lte: end } : {}) }, ...(cursor ? { id: { lt: cursor } } : {})
    },
    orderBy: { id: 'desc' }, take: pageSize + 1
  })
  const hasMore = rows.length > pageSize
  const items = rows.slice(0, pageSize).map(toHistoryItem)
  return { items, hasMore, nextCursor: hasMore ? items.at(-1)!.taskId : null }
}

// ------------------------------------------------------------------ 取消

/**
 * 取消规则（原 AiVideoTaskServiceImpl.cancel + DOC/ai-video-task-cancel-api.md）：
 * QUEUED/PREPARING → quotaConsumed=false（退额度）；SUBMITTING 及之后 → true；终态（含 SUBMIT_UNKNOWN）不可取消；已取消幂等返回首次结果。
 * mock 没有真实远端：Seedance 的「远端撤回」记在 Attempt.providerCancelStatus（SCHEDULED → SUCCEEDED）。
 */
export async function cancelTask(userId: number, taskIdRaw: unknown): Promise<CancelTaskResult> {
  const id = parseId(taskIdRaw)
  if (!id) notFound()
  for (let tries = 0; tries < 5; tries++) {
    const t = await prisma.aiVideoTask.findFirst({ where: { id, userId, capabilityType: { not: 'PREROLL_ANALYSIS' } }, include: { attempts: true } })
    if (!t) notFound()
    const route = QUOTA_ROUTE_OF[t.capabilityType as CapabilityType]
    if (t.status === 'CANCELED' && t.cancelResult) {
      const first = t.cancelResult as unknown as CancelTaskResult
      let refund = t.quotaRefundStatus as CancelTaskResult['quotaRefundStatus'] | null
      if (route && !first.quotaConsumed && refund !== 'REFUNDED') {
        refund = await refundQuota(userId, route, t.requestId)
        await prisma.aiVideoTask.update({ where: { id }, data: { quotaRefundStatus: refund } })
        if (refund !== 'REFUNDED') bad('任务已取消，但额度退回暂未完成，请使用同一任务ID重试取消', 503)
      }
      return { ...first, alreadyCanceled: true, ...(refund ? { quotaRefundStatus: refund } : {}) }
    }
    if (TERMINAL_STATUSES.includes(t.status as TaskStatus)) bad(AI_VIDEO_MESSAGES.alreadyFinished(t.status as TaskStatus), 409)
    const before = t.status as TaskStatus
    const isSeedance = t.capabilityType === 'SEEDANCE_VIDEO'
    const providerTaskId = t.attempts.find(a => a.providerTaskId)?.providerTaskId ?? null
    const quotaConsumed = !(before === 'QUEUED' || before === 'PREPARING')
    const submissionState: SubmissionState = before === 'QUEUED' || before === 'PREPARING' ? 'NOT_SUBMITTED' : before === 'SUBMITTING' && !providerTaskId ? 'IN_FLIGHT' : 'SUBMITTED'
    let providerCancelStatus: ProviderCancelStatus
    if (!quotaConsumed) providerCancelStatus = 'NOT_APPLICABLE'
    else if (!isSeedance) providerCancelStatus = 'NOT_SUPPORTED'
    else if (before === 'SUBMITTING') providerCancelStatus = providerTaskId ? 'SCHEDULED' : 'DEFERRED_UNTIL_SUBMIT_RETURNS'
    else if (before === 'PROVIDER_PROCESSING') providerCancelStatus = 'SCHEDULED'
    else providerCancelStatus = 'TOO_LATE'
    const now = new Date()
    const result: CancelTaskResult = {
      taskId: String(t.id), canceled: true, alreadyCanceled: false, status: 'CANCELED', statusBeforeCancel: before, stageAtCancel: t.stage, progressAtCancel: t.progress,
      providerSubmitted: submissionState === 'SUBMITTED', quotaConsumed, submissionState, providerCancelStatus,
      cancelScope: providerCancelStatus === 'SCHEDULED' || providerCancelStatus === 'DEFERRED_UNTIL_SUBMIT_RETURNS' ? 'LOCAL_AND_REMOTE_BEST_EFFORT' : 'LOCAL_ONLY',
      cancelTime: now.getTime()
    }
    // CAS：状态没变才取消（worker 可能同时在推进）
    const updated = await prisma.aiVideoTask.updateMany({
      where: { id, status: before },
      data: { status: 'CANCELED', finishTime: now, cancelStatusBefore: before, cancelQuotaConsumed: quotaConsumed, cancelResult: result as never, nextPollTime: now }
    })
    if (!updated.count) continue
    await prisma.aiVideoProviderAttempt.updateMany({ where: { taskId: id, status: { in: ['CREATED', 'SUBMITTING', 'PROCESSING'] } }, data: { status: 'CANCELED', finishTime: now, providerCancelStatus } })
    await prisma.aiVideoTaskItem.updateMany({ where: { taskId: id, status: { notIn: [...TERMINAL_STATUSES] } }, data: { status: 'CANCELED' } })
    if (providerCancelStatus === 'SCHEDULED') {
      // mock 远端撤回：提交后异步执行一次，不重试、不影响 CANCELED 与额度判定
      setTimeout(() => {
        prisma.aiVideoProviderAttempt.updateMany({ where: { taskId: id, providerTaskId: { not: null } }, data: { providerCancelStatus: 'SUCCEEDED', providerCancelTime: new Date() } }).catch(() => {})
      }, 500)
    }
    if (route && !quotaConsumed) {
      const refund = await refundQuota(userId, route, t.requestId)
      await prisma.aiVideoTask.update({ where: { id }, data: { quotaRefundStatus: refund } })
      if (refund !== 'REFUNDED') bad('任务已取消，但额度退回暂未完成，请使用同一任务ID重试取消', 503)
      return { ...result, quotaRefundStatus: refund }
    }
    return result
  }
  bad('任务状态变化频繁，请稍后重试', 409)
}

// ------------------------------------------------------------------ 候选 / 分片重试

/**
 * 只允许 IMAGE_CANDIDATE（任务 FAILED/PARTIAL_FAILED，item FAILED）与 VIDEO_SEGMENT（item FAILED/TIMEOUT）。
 * intent = retry:{taskId}:{itemId}:{requestId} 唯一，重复请求返回当前 item 状态。
 * 分镜：父任务保持终态，worker 扫描待重试候选；火山：父任务重新打开（reopenNarrationRetry）。
 */
export async function retryItem(userId: number, body: unknown): Promise<RetryTaskItemResult> {
  const b = requireBody(body)
  const requestId = readRequestId(b)
  const taskId = parseId(b.taskId)
  const itemId = parseId(b.itemId)
  if (!taskId) notFound()
  const t = await prisma.aiVideoTask.findFirst({ where: { id: taskId, userId, capabilityType: { not: 'PREROLL_ANALYSIS' } } })
  if (!t) notFound()
  const item = itemId ? await prisma.aiVideoTaskItem.findFirst({ where: { id: itemId, taskId } }) : null
  if (!item) bad(AI_VIDEO_MESSAGES.notRetryable, 409)
  const intent = `retry:${taskId}:${item.id}:${requestId}`
  const seen = await prisma.aiVideoProviderAttempt.findUnique({ where: { submitIntentKey: intent } })
  if (seen) {
    const cur = await prisma.aiVideoTaskItem.findUniqueOrThrow({ where: { id: item.id } })
    return { taskId: String(taskId), itemId: String(item.id), itemStatus: cur.status as TaskStatus }
  }
  const okImage = item.itemType === 'IMAGE_CANDIDATE' && ['FAILED', 'PARTIAL_FAILED'].includes(t.status) && item.status === 'FAILED'
  const okSegment = item.itemType === 'VIDEO_SEGMENT' && ['FAILED', 'TIMEOUT'].includes(item.status) && TERMINAL_STATUSES.includes(t.status as TaskStatus) && t.status !== 'CANCELED'
  if (!okImage && !okSegment) bad(AI_VIDEO_MESSAGES.notRetryable, 409)
  const now = new Date()
  const last = await prisma.aiVideoProviderAttempt.aggregate({ where: { taskId, itemId: item.id }, _max: { attemptNo: true } })
  try {
    await prisma.$transaction(async tx => {
      const changed = await tx.aiVideoTaskItem.updateMany({ where: { id: item.id, status: item.status }, data: { status: 'QUEUED', retryCount: { increment: 1 }, errorCode: null, errorMessage: null } })
      if (!changed.count) throw Object.assign(new Error('item changed'), { retryConflict: true })
      await tx.aiVideoProviderAttempt.create({
        data: { taskId, itemId: item.id, provider: 'MOCK_MEDIA', operation: 'ITEM_RETRY', attemptNo: (last._max.attemptNo ?? 0) + 1, callMode: 'ASYNC', submitIntentKey: intent, status: 'CREATED', requestSummary: { requestId } }
      })
      if (okSegment) {
        // 火山分片重试：父任务重新打开
        await tx.aiVideoTask.update({ where: { id: taskId }, data: { status: 'PROVIDER_PROCESSING', stage: 'WAITING_LAS_SEGMENTS', progress: 40, finishTime: null, errorCode: null, errorMessage: null, nextPollTime: now } })
      } else {
        await tx.aiVideoTask.update({ where: { id: taskId }, data: { nextPollTime: now } })
      }
    })
  } catch (e) {
    if ((e as { retryConflict?: boolean }).retryConflict) bad(AI_VIDEO_MESSAGES.notRetryable, 409)
    if (isUniqueViolation(e)) {
      const cur = await prisma.aiVideoTaskItem.findUniqueOrThrow({ where: { id: item.id } })
      return { taskId: String(taskId), itemId: String(item.id), itemStatus: cur.status as TaskStatus }
    }
    throw e
  }
  kickAiVideoWorker()
  return { taskId: String(taskId), itemId: String(item.id), itemStatus: 'QUEUED' }
}
