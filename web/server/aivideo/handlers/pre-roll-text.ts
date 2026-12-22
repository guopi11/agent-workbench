/**
 * PRE_ROLL_TEXT（本地 Qwen）：PREPARING → SUBMITTING（GENERATING_TEXT，20）→ 逐个候选生成（进度 20→90，每个候选后续租）
 * → 一个事务内写 count 个 TEXT_CANDIDATE（全部 SUCCEEDED）+ SUCCEEDED。任何候选最终失败 → 整个任务 FAILED（全有或全无）。
 * 每次模型调用记一条 AiVideoProviderAttempt（QWEN_LOCAL / CHAT_COMPLETION），任务记 promptVersion / requestModel / actualModel。
 * 重启恢复：租约过期后被重新领取时，上一轮停在 SUBMITTING 的 Attempt 记 FAILED(INTERRUPTED)，本地模型无成本，整轮重新生成。
 */
import type { CandidateStat } from '../types'
import { generatePreRollCandidates, TextGenerationError } from '../providers/qwen-text'
import { PRE_ROLL_TEXT_PROMPT_VERSION } from '../prompts/pre-roll-text'
import type { PreRollTextPayload } from '../schemas'
import { finish, isCanceled, moveTo, snapshotOf, type TaskRow } from './common'

const LEASE_MS = 5 * 60_000

export async function handlePreRollText(t: TaskRow) {
  const s = snapshotOf<PreRollTextPayload>(t)
  if (t.status === 'QUEUED' && !await moveTo(t, 'QUEUED', 'PREPARING', { stage: 'PREPARING', progress: 5 })) return
  if (t.status === 'PREPARING' && !await moveTo(t, 'PREPARING', 'SUBMITTING', { stage: 'GENERATING_TEXT', progress: 20, promptVersion: PRE_ROLL_TEXT_PROMPT_VERSION })) return
  if (t.status !== 'SUBMITTING') return
  await prisma.aiVideoProviderAttempt.updateMany({ where: { taskId: t.id, status: { in: ['SUBMITTING', 'PROCESSING'] } }, data: { status: 'FAILED', errorCode: 'INTERRUPTED', finishTime: new Date() } })
  const run = t.pollCount
  const started = Date.now()
  try {
    const out = await generatePreRollCandidates({
      dramaInfo: s.dramaInfo, referencePreRolls: s.referencePreRolls, count: s.count, durationSeconds: s.durationSeconds, angleOffset: t.id % 8,
      shouldStop: () => isCanceled(t.id),
      onCall: async r => {
        await prisma.aiVideoProviderAttempt.create({
          data: {
            taskId: t.id, provider: 'QWEN_LOCAL', operation: 'CHAT_COMPLETION', attemptNo: r.callNo, callMode: 'CLIENT_ASYNC',
            submitIntentKey: `pre-roll-text:${t.id}:${PRE_ROLL_TEXT_PROMPT_VERSION}:${run}:${r.index}:${r.callNo}`, status: r.ok ? 'SUCCEEDED' : 'FAILED',
            requestSummary: { candidateIndex: r.index, angle: r.angle, promptVersion: PRE_ROLL_TEXT_PROMPT_VERSION, repair: r.callNo > 1 },
            responseSummary: { raw: r.raw }, usageJson: { durationMs: r.durationMs, model: r.model }, errorMessage: r.error ?? null,
            submitTime: new Date(Date.now() - r.durationMs), finishTime: new Date()
          }
        }).catch(e => console.warn('[aivideo] 记录 Attempt 失败', (e as Error).message))
      },
      onCandidate: async (_stat, done) => {
        await prisma.aiVideoTask.updateMany({ where: { id: t.id, status: 'SUBMITTING' }, data: { progress: 20 + Math.floor((70 * done) / s.count), processingUntil: new Date(Date.now() + LEASE_MS) } })
      }
    })
    const summary = { candidateStats: out.stats, totalMs: out.totalMs, promptVersion: out.promptVersion }
    await prisma.$transaction(async tx => {
      const moved = await tx.aiVideoTask.updateMany({
        where: { id: t.id, status: 'SUBMITTING' },
        data: { status: 'SUCCEEDED', stage: 'COMPLETED', progress: 100, finishTime: new Date(), actualModel: out.actualModel, resultSummary: summary as never, processingUntil: null }
      })
      if (!moved.count) return
      await tx.aiVideoTaskItem.createMany({
        data: out.candidates.map((c, i) => ({ taskId: t.id, itemType: 'TEXT_CANDIDATE', itemIndex: i, status: 'SUCCEEDED', contentJson: c as never }))
      })
    })
  } catch (e) {
    if (e instanceof TextGenerationError) {
      if (e.code === 'CANCELED') return
      await finish(t, 'FAILED', { errorCode: e.code, errorMessage: e.message, resultSummary: { candidateStats: e.stats as CandidateStat[], totalMs: Date.now() - started, promptVersion: PRE_ROLL_TEXT_PROMPT_VERSION } }, 'SUBMITTING')
      return
    }
    throw e
  }
}
