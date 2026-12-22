/**
 * SEEDANCE_VIDEO（mock）：SUBMITTING_SEEDANCE(20) → WAITING_SEEDANCE(40) → TRANSFERRING_SEEDANCE_RESULT(75) → SUCCEEDED。
 * 产物：720×1280 mp4，时长 = durationSeconds，字幕显示旁白；有本地参考图时用第一张作背景。
 */
import { randomUUID } from 'node:crypto'
import { MOCK_DURATION_MS, SEEDANCE_LIMITS, type Shot } from '#shared/aivideo'
import { mockDuration, mockShouldFail } from '../common'
import { buildSeedancePrompt, SEEDANCE_PROMPT_VERSION } from '../prompts/media'
import type { ResolvedRef } from '../resolve'
import { createAttempt, finish, localPathOf, moveTo, release, saveOutput, snapshotOf, splitSentences, type TaskRow } from './common'

interface Snap { model: string; shots: Shot[]; narrationText: string | null; voiceStyle: string | null; voiceId: string | null; requirements: string | null; durationSeconds: number; referenceImages: ResolvedRef[]; referenceVideos: ResolvedRef[] }

export async function handleSeedance(t: TaskRow) {
  const s = snapshotOf<Snap>(t)
  if (t.status === 'QUEUED') {
    if (await moveTo(t, 'QUEUED', 'PREPARING', { stage: 'PREPARING', progress: 5 })) return release(t.id, 0)
    return
  }
  if (t.status === 'PREPARING') {
    const prompt = buildSeedancePrompt(s, { images: s.referenceImages, videos: s.referenceVideos })
    if (!await moveTo(t, 'PREPARING', 'SUBMITTING', { stage: 'SUBMITTING_SEEDANCE', progress: 20, promptVersion: SEEDANCE_PROMPT_VERSION, actualModel: `mock:${s.model}` })) return
    const content = [
      { type: 'text', text: prompt },
      ...s.referenceImages.map(r => ({ type: 'image_url', role: 'reference_image', url: r.providerAssetId ? `asset://${r.providerAssetId}` : r.url })),
      ...(s.voiceId ? [{ type: 'audio_url', role: 'reference_audio', voiceId: s.voiceId }] : []),
      ...s.referenceVideos.map(r => ({ type: 'video_url', role: 'reference_video', url: r.providerAssetId ? `asset://${r.providerAssetId}` : r.url }))
    ]
    await createAttempt(t, {
      operation: 'GENERATE_VIDEO', attemptNo: 1, intent: `seedance:${t.id}:1`, providerTaskId: `mock-sd-${randomUUID()}`,
      dueInMs: mockDuration(`seedance-${t.id}`, MOCK_DURATION_MS.SEEDANCE_VIDEO),
      requestSummary: { model: s.model, content, generate_audio: true, resolution: '720p', ratio: '9:16', duration: s.durationSeconds, watermark: false }
    })
    if (await moveTo(t, 'SUBMITTING', 'PROVIDER_PROCESSING', { stage: 'WAITING_SEEDANCE', progress: 40 })) return release(t.id, 1000)
    return
  }
  if (t.status === 'PROVIDER_PROCESSING') {
    const attempt = await prisma.aiVideoProviderAttempt.findFirst({ where: { taskId: t.id, operation: 'GENERATE_VIDEO' }, orderBy: { attemptNo: 'desc' } })
    if (!attempt) return finish(t, 'FAILED', { errorCode: 'SEEDANCE_ATTEMPT_MISSING', errorMessage: '视频生成任务状态异常，请重新创建。' }).then(() => {})
    if (Date.now() - t.createdAt.getTime() > SEEDANCE_LIMITS.taskTimeoutSeconds * 1000) {
      await prisma.aiVideoProviderAttempt.update({ where: { id: attempt.id }, data: { status: 'TIMEOUT', finishTime: new Date() } })
      await finish(t, 'TIMEOUT', { errorCode: 'SEEDANCE_TIMEOUT', errorMessage: '视频生成超时，请重新创建。' })
      return
    }
    const left = (attempt.dueAt?.getTime() ?? 0) - Date.now()
    if (left > 0) return release(t.id, Math.min(2000, left))
    const fail = mockShouldFail([s.requirements, s.narrationText, ...s.shots.map(x => x.visualContent)], attempt.attemptNo)
    if (fail) {
      await prisma.aiVideoProviderAttempt.update({ where: { id: attempt.id }, data: { status: 'FAILED', finishTime: new Date(), errorCode: 'SEEDANCE_TASK_FAILED', errorMessage: 'mock provider failed' } })
      await finish(t, 'FAILED', { errorCode: 'SEEDANCE_TASK_FAILED', errorMessage: `视频生成失败（模拟：要求、旁白或画面内容包含「${fail === 'always' ? '失败测试' : '失败一次'}」）` })
      return
    }
    await prisma.aiVideoProviderAttempt.update({ where: { id: attempt.id }, data: { status: 'SUCCEEDED', finishTime: new Date(), responseSummary: { status: 'succeeded' } } })
    if (!await moveTo(t, 'PROVIDER_PROCESSING', 'TRANSFERRING', { stage: 'TRANSFERRING_SEEDANCE_RESULT', progress: 75 })) return
    const bg = s.referenceImages.map(r => localPathOf(r.url)).find(Boolean) ?? undefined
    const media = await synthVideo({
      width: 720, height: 1280, durationSec: s.durationSeconds, title: 'AI 前贴（模拟 Seedance）',
      subtitle: `${s.model} · ${s.durationSeconds}s · ${s.shots.length} 镜`, backgroundImage: bg,
      voiceLines: s.narrationText ? splitSentences(s.narrationText, 14) : [], music: true
    }, { ownerId: t.userId, source: 'aivideo', meta: { aiVideoTaskId: t.id, capability: 'SEEDANCE_VIDEO' } })
    const asset = await saveOutput(t, media, 'VIDEO_RESULT')
    if (!await finish(t, 'SUCCEEDED', {}, 'TRANSFERRING')) {
      await prisma.aiVideoAsset.update({ where: { id: asset.id }, data: { deletedAt: new Date() } })
    }
  }
}
