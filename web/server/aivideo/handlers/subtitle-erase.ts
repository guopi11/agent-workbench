/**
 * VOLCANO_SUBTITLE_ERASE（mock）：SUBMITTING_LAS_DIRECT(20) → WAITING_LAS(40) → TRANSFERRING_RESULT(75) → SUCCEEDED。
 * 产物：本地输入用 FFmpeg 对底部字幕区做 boxblur 覆盖（尺寸、时长、音轨与输入一致）；外部地址退回合成视频（尺寸 / 时长取已知值）。
 */
import { randomUUID } from 'node:crypto'
import { MOCK_DURATION_MS } from '#shared/aivideo'
import { mockDuration, mockShouldFail, safeDecode } from '../common'
import { eraseSubtitleBand } from '../media'
import type { ResolvedMediaInput } from '../resolve'
import { createAttempt, finish, localPathOf, moveTo, release, saveOutput, snapshotOf, type TaskRow } from './common'

interface Snap { input: ResolvedMediaInput }

export async function handleSubtitleErase(t: TaskRow) {
  const s = snapshotOf<Snap>(t)
  if (t.status === 'QUEUED') {
    if (await moveTo(t, 'QUEUED', 'PREPARING', { stage: 'PREPARING', progress: 5 })) return release(t.id, 0)
    return
  }
  if (t.status === 'PREPARING') {
    if (!await moveTo(t, 'PREPARING', 'SUBMITTING', { stage: 'SUBMITTING_LAS_DIRECT', progress: 20, actualModel: 'mock-las-subtitle-erase' })) return
    await createAttempt(t, { operation: 'SUBTITLE_ERASE', attemptNo: 1, intent: `subtitle-erase-direct-${t.id}`, providerTaskId: `mock-las-${randomUUID()}`, dueInMs: mockDuration(`se-${t.id}`, MOCK_DURATION_MS.VOLCANO_SUBTITLE_ERASE), requestSummary: { video_url: s.input.url } })
    if (await moveTo(t, 'SUBMITTING', 'PROVIDER_PROCESSING', { stage: 'WAITING_LAS', progress: 40 })) return release(t.id, 1000)
    return
  }
  if (t.status !== 'PROVIDER_PROCESSING') return
  const attempt = await prisma.aiVideoProviderAttempt.findFirst({ where: { taskId: t.id, operation: 'SUBTITLE_ERASE' }, orderBy: { attemptNo: 'desc' } })
  if (!attempt) { await finish(t, 'FAILED', { errorCode: 'LAS_ATTEMPT_MISSING', errorMessage: '字幕擦除任务状态异常，请重新创建。' }); return }
  if (Date.now() - t.createdAt.getTime() > 3600_000) { await finish(t, 'TIMEOUT', { errorCode: 'LAS_TIMEOUT', errorMessage: '处理超时，请重新创建。' }); return }
  const left = (attempt.dueAt?.getTime() ?? 0) - Date.now()
  if (left > 0) return release(t.id, Math.min(2000, left))
  const media0 = s.input.localMediaId ? await prisma.mediaFile.findUnique({ where: { id: s.input.localMediaId } }) : null
  const fail = mockShouldFail([safeDecode(s.input.url), media0?.originalName], attempt.attemptNo)
  if (fail) {
    await prisma.aiVideoProviderAttempt.update({ where: { id: attempt.id }, data: { status: 'FAILED', finishTime: new Date(), errorCode: 'LAS_TASK_FAILED' } })
    await finish(t, 'FAILED', { errorCode: 'LAS_TASK_FAILED', errorMessage: `字幕擦除失败（模拟：输入文件名或地址包含「${fail === 'always' ? '失败测试' : '失败一次'}」）` })
    return
  }
  await prisma.aiVideoProviderAttempt.update({ where: { id: attempt.id }, data: { status: 'SUCCEEDED', finishTime: new Date() } })
  if (!await moveTo(t, 'PROVIDER_PROCESSING', 'TRANSFERRING', { stage: 'TRANSFERRING_RESULT', progress: 75 })) return
  const local = localPathOf(s.input.url)
  const meta = { aiVideoTaskId: t.id, capability: 'VOLCANO_SUBTITLE_ERASE' }
  const media = local
    ? await eraseSubtitleBand(local, { ownerId: t.userId, meta })
    : await synthVideo({ width: s.input.width ?? 720, height: s.input.height ?? 1280, durationSec: Math.max(1, (s.input.durationMs ?? 30_000) / 1000), title: '字幕已擦除（模拟）', subtitle: s.input.url.slice(0, 60), music: true }, { ownerId: t.userId, source: 'aivideo', meta })
  const asset = await saveOutput(t, media, 'FINAL_VIDEO')
  if (!await finish(t, 'SUCCEEDED', {}, 'TRANSFERRING')) await prisma.aiVideoAsset.update({ where: { id: asset.id }, data: { deletedAt: new Date() } })
}
