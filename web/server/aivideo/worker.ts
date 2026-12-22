/**
 * AI 视频 worker（原 AiVideoTaskOrchestrator + XXL-Job 周期扫描 + 即时派发）：由 server/plugins/aivideo-worker.ts 每 2 秒调用。
 *
 * 领取（aivideo.md §8.3）：UPDATE … WHERE id IN (SELECT … nextPollTime ≤ now AND 租约空或过期 … FOR UPDATE SKIP LOCKED) SET processingUntil = now + 5min，
 * 时间一律由应用传参（列是不带时区的 timestamp，见 generate.ts 注释）。另扫「终态分镜任务里待重试的候选」（原 dispatchRetries）。
 * 并发：mock 能力最多 4 个任务并行；本地 Qwen（PRE_ROLL_TEXT / PREROLL_ANALYSIS）全局 1 个（进程内文本槽，助手工具也排同一个槽）。
 * 每个任务在后台推进，tick 本身不等长任务；处理完清租约并写下一次 nextPollTime。崩溃后租约过期，下一轮自然恢复。
 */
import { handlePrerollAnalysis } from './preroll-analysis'
import { handlePreRollText } from './handlers/pre-roll-text'
import { handleSeedance } from './handlers/seedance-video'
import { handleStoryboard } from './handlers/storyboard-image'
import { handleSubtitleErase } from './handlers/subtitle-erase'
import { handleTencent } from './handlers/tencent-narration'
import { handleVolcano } from './handlers/volcano-narration'
import { finish, type TaskRow } from './handlers/common'
import { refundQuota } from './quota'
import { tickPortraits } from './portraits'
import { textSlotBusy, withTextSlot } from './providers/qwen-text'
import { MOCK_CAPABILITIES, NON_TERMINAL, TEXT_CAPABILITIES } from './types'
import { registerAiVideoTick } from './worker-kick'
import { QUOTA_ROUTE_OF, type CapabilityType } from '#shared/aivideo'

const LEASE_MS = 5 * 60_000
const MOCK_CONCURRENCY = Number(process.env.AIVIDEO_MOCK_CONCURRENCY || 4)
const inflight = new Set<number>()
let textInflight = 0
let running = false
let lastSweep = 0

const HANDLERS: Record<string, (t: TaskRow) => Promise<unknown>> = {
  PRE_ROLL_TEXT: handlePreRollText,
  PREROLL_ANALYSIS: handlePrerollAnalysis,
  STORYBOARD_IMAGE: handleStoryboard,
  SEEDANCE_VIDEO: handleSeedance,
  VOLCANO_NARRATION: handleVolcano,
  TENCENT_NARRATION: handleTencent,
  VOLCANO_SUBTITLE_ERASE: handleSubtitleErase
}

async function claim(caps: readonly string[], limit: number): Promise<number[]> {
  if (limit <= 0) return []
  const now = new Date()
  const rows = await prisma.$queryRawUnsafe<Array<{ id: number }>>(
    `UPDATE "AiVideoTask" SET "processingUntil" = $2, "pollCount" = "pollCount" + 1
      WHERE id IN (
        SELECT t.id FROM "AiVideoTask" t
         WHERE t."capabilityType" = ANY($3::text[])
           AND t."nextPollTime" <= $1
           AND (t."processingUntil" IS NULL OR t."processingUntil" < $1)
           AND (t.status = ANY($4::text[])
                OR (t."capabilityType" = 'STORYBOARD_IMAGE' AND t.status IN ('FAILED', 'PARTIAL_FAILED')
                    AND EXISTS (SELECT 1 FROM "AiVideoTaskItem" i WHERE i."taskId" = t.id AND i.status IN ('QUEUED', 'PROVIDER_PROCESSING'))))
         ORDER BY t."nextPollTime" LIMIT $5
         FOR UPDATE SKIP LOCKED)
      RETURNING id`,
    now, new Date(now.getTime() + LEASE_MS), [...caps], [...NON_TERMINAL], limit)
  return rows.map(r => Number(r.id))
}

async function runTask(id: number) {
  inflight.add(id)
  try {
    const t = await prisma.aiVideoTask.findUnique({ where: { id } })
    if (!t) return
    const h = HANDLERS[t.capabilityType]
    if (!h) { await finish(t, 'FAILED', { errorCode: 'HANDLER_NOT_FOUND', errorMessage: '任务处理器不可用，请联系开发人员。' }); return }
    await h(t)
  } catch (e) {
    console.error('[aivideo-worker] 处理任务失败', id, e)
    const t = await prisma.aiVideoTask.findUnique({ where: { id } }).catch(() => null)
    if (t && NON_TERMINAL.includes(t.status as never)) {
      await finish(t, 'FAILED', { errorCode: 'PROCESS_FAILED', errorMessage: `处理失败：${(e as Error).message.split('\n')[0]!.slice(0, 200)}` }).catch(() => {})
    }
  } finally {
    inflight.delete(id)
    // 没有显式 release 的分支（如已终态）也清掉租约
    await prisma.aiVideoTask.updateMany({ where: { id, processingUntil: { not: null }, status: { notIn: [...NON_TERMINAL] } }, data: { processingUntil: null } }).catch(() => {})
  }
}

/** 退款补偿：Redis 暂时失败的退回（REFUND_PENDING）定期重试 */
async function sweepRefunds() {
  const rows = await prisma.aiVideoTask.findMany({ where: { quotaRefundStatus: 'REFUND_PENDING' }, take: 20 })
  for (const t of rows) {
    const route = QUOTA_ROUTE_OF[t.capabilityType as CapabilityType]
    if (!route) continue
    const r = await refundQuota(t.userId, route, t.requestId)
    if (r === 'REFUNDED') await prisma.aiVideoTask.update({ where: { id: t.id }, data: { quotaRefundStatus: r } })
  }
}

export async function tickAiVideoWorker() {
  if (running) return
  running = true
  try {
    await tickPortraits()
    const mockIds = await claim(MOCK_CAPABILITIES, MOCK_CONCURRENCY - inflight.size + textInflight)
    for (const id of mockIds) void runTask(id)
    if (textInflight === 0 && !textSlotBusy()) {
      const [textId] = await claim(TEXT_CAPABILITIES, 1)
      if (textId) {
        textInflight++
        void withTextSlot(() => runTask(textId)).finally(() => { textInflight-- })
      }
    }
    if (Date.now() - lastSweep > 30_000) {
      lastSweep = Date.now()
      await sweepRefunds()
    }
  } finally {
    running = false
  }
}

registerAiVideoTick(tickAiVideoWorker)
