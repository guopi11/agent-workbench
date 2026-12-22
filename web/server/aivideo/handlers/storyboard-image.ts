/**
 * STORYBOARD_IMAGE（mock）：进入 SUBMITTING 时一次建 count 个 IMAGE_CANDIDATE，每个候选独立 Attempt（3~7 秒），
 * 进度 20 → 90 平均步进；聚合：全成功 SUCCEEDED / 部分 PARTIAL_FAILED（IMAGE_CANDIDATE_FAILED）/ 全失败 FAILED。
 * 重试：父任务保持终态，这里处理 QUEUED 的候选，结束后按「至少 1 个成功才更新」重新聚合（原 aggregateExplicitRetry）。
 */
import { MOCK_DURATION_MS, type Shot } from '#shared/aivideo'
import { mockDuration, mockShouldFail } from '../common'
import { synthStoryboardSheet } from '../media'
import { buildStoryboardPrompt, STORYBOARD_PROMPT_VERSION } from '../prompts/media'
import { createAttempt, finish, isTerminal, moveTo, release, saveOutput, snapshotOf, type TaskRow } from './common'

interface Snap { shots: Shot[]; requirements: string | null; count: number }

export async function handleStoryboard(t: TaskRow) {
  const s = snapshotOf<Snap>(t)
  if (t.status === 'QUEUED') {
    if (await moveTo(t, 'QUEUED', 'PREPARING', { stage: 'PREPARING', progress: 5 })) return release(t.id, 0)
    return
  }
  if (t.status === 'PREPARING') {
    if (!await moveTo(t, 'PREPARING', 'SUBMITTING', { stage: 'GENERATING_IMAGES', progress: 20, promptVersion: STORYBOARD_PROMPT_VERSION, actualModel: 'mock-image' })) return
    await prisma.aiVideoTaskItem.createMany({ data: Array.from({ length: s.count }, (_, i) => ({ taskId: t.id, itemType: 'IMAGE_CANDIDATE', itemIndex: i, status: 'QUEUED' })), skipDuplicates: true })
    if (await moveTo(t, 'SUBMITTING', 'PROVIDER_PROCESSING', { stage: 'GENERATING_IMAGES', progress: 20 })) return release(t.id, 0)
    return
  }
  const retrying = isTerminal(t.status)
  if (t.status !== 'PROVIDER_PROCESSING' && !retrying) return
  const prompt = buildStoryboardPrompt(s.shots, s.requirements)
  const items = await prisma.aiVideoTaskItem.findMany({ where: { taskId: t.id, itemType: 'IMAGE_CANDIDATE' }, orderBy: { itemIndex: 'asc' } })
  let nextDue = 2000
  for (const item of items) {
    if (item.status === 'QUEUED') {
      // 首次提交或显式重试：重试时复用 /tasks/items/retry 建好的 ITEM_RETRY Attempt
      const pending = await prisma.aiVideoProviderAttempt.findFirst({ where: { taskId: t.id, itemId: item.id, status: 'CREATED' }, orderBy: { attemptNo: 'desc' } })
      const due = mockDuration(`sb-${item.id}-${item.retryCount}`, MOCK_DURATION_MS.STORYBOARD_IMAGE)
      if (pending) {
        await prisma.aiVideoProviderAttempt.update({ where: { id: pending.id }, data: { status: 'PROCESSING', submitTime: new Date(), dueAt: new Date(Date.now() + due), requestSummary: { ...((pending.requestSummary as object | null) ?? {}), model: 'gpt-image-2', prompt, n: 1, quality: 'low' } } })
      } else {
        await createAttempt(t, { itemId: item.id, operation: 'IMAGE_GENERATION', attemptNo: 1, intent: `storyboard-image:${t.id}:${item.id}:1`, dueInMs: due, requestSummary: { model: 'gpt-image-2', prompt, n: 1, quality: 'low' } })
      }
      await prisma.aiVideoTaskItem.updateMany({ where: { id: item.id, status: 'QUEUED' }, data: { status: 'PROVIDER_PROCESSING' } })
      nextDue = Math.min(nextDue, due)
      continue
    }
    if (item.status !== 'PROVIDER_PROCESSING') continue
    const attempt = await prisma.aiVideoProviderAttempt.findFirst({ where: { taskId: t.id, itemId: item.id, status: 'PROCESSING' }, orderBy: { attemptNo: 'desc' } })
    if (!attempt) {
      await prisma.aiVideoTaskItem.update({ where: { id: item.id }, data: { status: 'FAILED', errorCode: 'IMAGE_ATTEMPT_MISSING', errorMessage: '图片生成任务状态异常，可重试该候选。' } })
      continue
    }
    const left = (attempt.dueAt?.getTime() ?? 0) - Date.now()
    if (left > 0) { nextDue = Math.min(nextDue, left); continue }
    const fail = mockShouldFail([s.requirements, ...s.shots.map(x => x.visualContent)], attempt.attemptNo, item.itemIndex)
    if (fail) {
      await prisma.aiVideoProviderAttempt.update({ where: { id: attempt.id }, data: { status: 'FAILED', finishTime: new Date(), errorCode: 'MOCK_IMAGE_FAILED' } })
      await prisma.aiVideoTaskItem.update({ where: { id: item.id }, data: { status: 'FAILED', errorCode: 'MOCK_IMAGE_FAILED', errorMessage: `分镜图生成失败（模拟：要求或画面内容包含「${fail === 'always' ? '失败测试' : '失败一次'}」）` } })
      continue
    }
    try {
      const media = await synthStoryboardSheet(s.shots, { candidateIndex: item.itemIndex, ownerId: t.userId, meta: { aiVideoTaskId: t.id, itemId: item.id } })
      await prisma.$transaction(async tx => {
        await tx.aiVideoAsset.updateMany({ where: { itemId: item.id, assetRole: 'IMAGE_CANDIDATE' }, data: { deletedAt: new Date() } })
        await tx.aiVideoProviderAttempt.update({ where: { id: attempt.id }, data: { status: 'SUCCEEDED', finishTime: new Date(), responseSummary: { mediaFileId: media.id } } })
        await tx.aiVideoTaskItem.update({ where: { id: item.id }, data: { status: 'SUCCEEDED', errorCode: null, errorMessage: null, contentJson: { mediaFileId: media.id, sourceType: 'MOCK_MEDIA' } } })
      })
      const asset = await saveOutput(t, media, 'IMAGE_CANDIDATE', item.id)
      await prisma.aiVideoTaskItem.update({ where: { id: item.id }, data: { contentJson: { assetId: String(asset.id), sourceType: 'MOCK_MEDIA' } } })
    } catch (e) {
      await prisma.aiVideoProviderAttempt.update({ where: { id: attempt.id }, data: { status: 'FAILED', finishTime: new Date(), errorMessage: (e as Error).message.slice(0, 500) } })
      await prisma.aiVideoTaskItem.update({ where: { id: item.id }, data: { status: 'FAILED', errorCode: 'IMAGE_COMPLETE_FAILED', errorMessage: '图片校验或保存失败，可重试该候选。' } })
    }
  }
  const latest = await prisma.aiVideoTaskItem.findMany({ where: { taskId: t.id, itemType: 'IMAGE_CANDIDATE' } })
  const ok = latest.filter(i => i.status === 'SUCCEEDED').length
  const bad = latest.filter(i => i.status === 'FAILED' || i.status === 'TIMEOUT').length
  const running = latest.length - ok - bad
  if (running > 0) {
    if (!retrying) await prisma.aiVideoTask.updateMany({ where: { id: t.id, status: 'PROVIDER_PROCESSING' }, data: { progress: 20 + Math.floor((70 * (ok + bad)) / Math.max(1, latest.length)) } })
    return release(t.id, Math.max(500, nextDue))
  }
  const summary = { succeeded: ok, failed: bad }
  if (retrying) {
    // 显式重试后的重新聚合：至少 1 个成功才更新
    if (ok > 0) {
      await prisma.aiVideoTask.update({
        where: { id: t.id },
        data: bad === 0
          ? { status: 'SUCCEEDED', stage: 'COMPLETED', progress: 100, errorCode: null, errorMessage: null, finishTime: new Date(), resultSummary: summary, processingUntil: null }
          : { status: 'PARTIAL_FAILED', errorCode: 'IMAGE_CANDIDATE_FAILED', errorMessage: `分镜图候选成功 ${ok} 个，失败 ${bad} 个`, finishTime: new Date(), resultSummary: summary, processingUntil: null }
      })
    } else await release(t.id, 0)
    return
  }
  t.progress = 90
  if (bad === 0) await finish(t, 'SUCCEEDED', { resultSummary: summary }, 'PROVIDER_PROCESSING')
  else if (ok > 0) await finish(t, 'PARTIAL_FAILED', { errorCode: 'IMAGE_CANDIDATE_FAILED', errorMessage: `分镜图候选成功 ${ok} 个，失败 ${bad} 个`, resultSummary: summary }, 'PROVIDER_PROCESSING')
  else await finish(t, 'FAILED', { errorCode: 'MOCK_IMAGE_FAILED', errorMessage: `分镜图候选全部失败（${bad} 个），可重试失败的候选`, resultSummary: summary }, 'PROVIDER_PROCESSING')
}
