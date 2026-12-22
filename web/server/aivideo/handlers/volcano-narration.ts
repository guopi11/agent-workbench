/**
 * VOLCANO_NARRATION（mock）：
 * PREPARING（确定输入时长：资产时长 → 旁路 probedDurationMs → ffprobe → 120 秒；校验 20～1800 秒）
 * → SUBMITTING_LAS_SEGMENTS(30)：按原规划器规则在均匀点切分（≤285 秒一片，最多 7 片，每片 20～285 秒，首尾相接）
 * → WAITING_LAS_SEGMENTS(40~)：每片独立 Attempt（8~15 秒）
 * → TRANSFERRING_SEGMENT_ARTIFACTS(60~)：每片产出 3 个工件：分片视频（FINAL_VIDEO，挂 itemId）、narration.srt、narration_script.json（校验后只存不返回）
 * → SEGMENTS_TRANSFERRED(85) → ASSEMBLING_SEGMENTS(90)：多片 concat 成 task 级 FINAL_VIDEO；单片复用分片资产 → SUCCEEDED
 * 部分成功 PARTIAL_FAILED（SEGMENT_FAILED），可重试失败 / 超时分片（父任务重新打开）。
 */
import { AI_VIDEO_MESSAGES, MOCK_DURATION_MS, VOLCANO_NARRATION_LIMITS } from '#shared/aivideo'
import { probe } from '../../utils/ffmpeg'
import { layoutTranscript, type TranscriptLine } from '../../utils/media-synth'
import { mockDuration, mockShouldFail } from '../common'
import { buildNarrationJson, buildSrt, concatVideos, cutWithCaptions, saveTextAsset, validateNarrationJson, validateSrt } from '../media'
import { buildVolcanoStylePrompt, VOLCANO_PROMPT_VERSION } from '../prompts/media'
import type { ResolvedMediaInput } from '../resolve'
import { createAttempt, finish, localPathOf, moveTo, release, saveOutput, snapshotOf, type TaskRow } from './common'
import { writeNarrationLines } from './narration-writer'

interface Snap { requirements: string | null; blankDensity: string; input: ResolvedMediaInput; probedDurationMs: number | null }

/** 原 VolcanoNarrationSegmentPlanner（mock 没有关键帧，在均匀点切） */
export function planSegments(durationMs: number): Array<{ startMs: number; endMs: number }> {
  const maxMs = VOLCANO_NARRATION_LIMITS.segmentMaxSeconds * 1000
  if (durationMs <= maxMs) return [{ startMs: 0, endMs: durationMs }]
  const count = Math.min(VOLCANO_NARRATION_LIMITS.maxSegments, Math.ceil(durationMs / maxMs))
  return Array.from({ length: count }, (_, k) => ({ startMs: Math.round((k * durationMs) / count), endMs: Math.round(((k + 1) * durationMs) / count) }))
}

async function inputDurationMs(s: Snap): Promise<number> {
  if (s.input.durationMs) return s.input.durationMs
  if (s.probedDurationMs) return s.probedDurationMs
  const p = localPathOf(s.input.url)
  if (p) { try { const r = await probe(p); if (r.durationMs) return r.durationMs } catch { /* 继续退回默认 */ } }
  return 120_000
}

async function sourceTranscript(s: Snap, startMs: number, endMs: number): Promise<{ title: string | null; text: string | null }> {
  const m = s.input.localMediaId ? await prisma.mediaFile.findUnique({ where: { id: s.input.localMediaId } }) : null
  const tr = ((m?.meta as { transcript?: TranscriptLine[] } | null)?.transcript ?? []).filter(l => l.startMs < endMs && l.endMs > startMs)
  return { title: m?.originalName ?? null, text: tr.length ? tr.map(l => l.text).join(' ') : null }
}

export async function handleVolcano(t: TaskRow) {
  const s = snapshotOf<Snap>(t)
  if (t.status === 'QUEUED') {
    if (await moveTo(t, 'QUEUED', 'PREPARING', { stage: 'PREPARING', progress: 5 })) return release(t.id, 0)
    return
  }
  if (t.status === 'PREPARING') {
    const d = await inputDurationMs(s)
    if (d < VOLCANO_NARRATION_LIMITS.minInputSeconds * 1000 || d > VOLCANO_NARRATION_LIMITS.maxInputSeconds * 1000) {
      await finish(t, 'FAILED', { errorCode: 'INPUT_DURATION_INVALID', errorMessage: `${AI_VIDEO_MESSAGES.volcanoDuration}（当前 ${(d / 1000).toFixed(1)} 秒）` })
      return
    }
    if (!await moveTo(t, 'PREPARING', 'SUBMITTING', { stage: 'SUBMITTING_LAS_SEGMENTS', progress: 30, promptVersion: VOLCANO_PROMPT_VERSION, actualModel: 'mock-las-narration' })) return
    const plan = planSegments(d)
    await prisma.aiVideoTaskItem.createMany({ data: plan.map((p, i) => ({ taskId: t.id, itemType: 'VIDEO_SEGMENT', itemIndex: i, status: 'QUEUED', startMs: p.startMs, endMs: p.endMs })), skipDuplicates: true })
    await prisma.aiVideoTask.update({ where: { id: t.id }, data: { resultSummary: { inputDurationMs: d, segments: plan.length } } })
    if (await moveTo(t, 'SUBMITTING', 'PROVIDER_PROCESSING', { stage: 'WAITING_LAS_SEGMENTS', progress: 40 })) return release(t.id, 0)
    return
  }
  if (t.status !== 'PROVIDER_PROCESSING' && t.status !== 'TRANSFERRING' && t.status !== 'ASSEMBLING') return
  const items = await prisma.aiVideoTaskItem.findMany({ where: { taskId: t.id, itemType: 'VIDEO_SEGMENT' }, orderBy: { itemIndex: 'asc' } })
  const stylePrompt = buildVolcanoStylePrompt(s.requirements)
  let nextDue = 2000
  for (const item of items) {
    if (item.status === 'QUEUED') {
      const pending = await prisma.aiVideoProviderAttempt.findFirst({ where: { taskId: t.id, itemId: item.id, status: 'CREATED' }, orderBy: { attemptNo: 'desc' } })
      const due = mockDuration(`vn-${item.id}-${item.retryCount}`, MOCK_DURATION_MS.VOLCANO_NARRATION)
      const req = { video_url: `mock-tos://aivideo/${t.id}/segment-${item.itemIndex}/input`, output_tos_path: `mock-tos://aivideo/${t.id}/segment-${item.itemIndex}/output/`, style_prompt: stylePrompt, blank_density: s.blankDensity.toLowerCase() }
      if (pending) await prisma.aiVideoProviderAttempt.update({ where: { id: pending.id }, data: { status: 'PROCESSING', submitTime: new Date(), dueAt: new Date(Date.now() + due), requestSummary: req } })
      else await createAttempt(t, { itemId: item.id, operation: 'SHORT_DRAMA_NARRATION', attemptNo: 1, intent: `volcano-narration:${t.id}:${item.id}:1`, dueInMs: due, requestSummary: req, providerTaskId: `mock-las-${t.id}-${item.itemIndex}` })
      await prisma.aiVideoTaskItem.updateMany({ where: { id: item.id, status: 'QUEUED' }, data: { status: 'PROVIDER_PROCESSING' } })
      nextDue = Math.min(nextDue, due)
      continue
    }
    if (item.status !== 'PROVIDER_PROCESSING') continue
    const attempt = await prisma.aiVideoProviderAttempt.findFirst({ where: { taskId: t.id, itemId: item.id, status: 'PROCESSING' }, orderBy: { attemptNo: 'desc' } })
    if (!attempt) { await prisma.aiVideoTaskItem.update({ where: { id: item.id }, data: { status: 'FAILED', errorCode: 'LAS_TASK_FAILED', errorMessage: '解说分片处理失败，可重试此分片。' } }); continue }
    const left = (attempt.dueAt?.getTime() ?? 0) - Date.now()
    if (left > 0) { nextDue = Math.min(nextDue, left); continue }
    const fail = mockShouldFail([s.requirements], attempt.attemptNo, item.itemIndex)
    if (fail) {
      await prisma.aiVideoProviderAttempt.update({ where: { id: attempt.id }, data: { status: 'FAILED', finishTime: new Date(), errorCode: 'LAS_TASK_FAILED' } })
      await prisma.aiVideoTaskItem.update({ where: { id: item.id }, data: { status: 'FAILED', errorCode: 'LAS_TASK_FAILED', errorMessage: `解说分片处理失败（模拟：要求包含「${fail === 'always' ? '失败测试' : '失败一次'}」），可重试此分片。` } })
      continue
    }
    // 转存工件
    await prisma.aiVideoTask.updateMany({ where: { id: t.id, status: 'PROVIDER_PROCESSING' }, data: { stage: 'TRANSFERRING_SEGMENT_ARTIFACTS', progress: Math.max(60, t.progress) } })
    try {
      const startMs = item.startMs ?? 0
      const endMs = item.endMs ?? startMs + 30_000
      const segSec = (endMs - startMs) / 1000
      const src = await sourceTranscript(s, startMs, endMs)
      const written = await writeNarrationLines({ language: 'en', lineCount: Math.round(segSec / 6), requirements: s.requirements, title: src.title, transcript: src.text, segmentNo: item.itemIndex + 1, segmentCount: items.length })
      const lines = layoutTranscript(written.lines, segSec)
      const local = localPathOf(s.input.url)
      const video = local
        ? await cutWithCaptions(local, { startSec: startMs / 1000, durationSec: segSec, lines, ownerId: t.userId, meta: { aiVideoTaskId: t.id, itemId: item.id } })
        : await synthVideo({ width: s.input.width ?? 720, height: s.input.height ?? 1280, durationSec: segSec, title: `火山解说 · 分片 ${item.itemIndex + 1}（模拟）`, subtitle: s.input.url.slice(0, 60), voiceLines: lines }, { ownerId: t.userId, source: 'aivideo', meta: { aiVideoTaskId: t.id, itemId: item.id } })
      const srt = buildSrt(lines)
      const json = buildNarrationJson(lines, { segment: item.itemIndex + 1, language: 'en', source: written.source })
      const invalid = validateSrt(srt) ?? validateNarrationJson(json)
      if (invalid) throw new Error(invalid)
      const srtMedia = await saveTextAsset(srt, 'srt', t.userId, { aiVideoTaskId: t.id, itemId: item.id })
      const jsonMedia = await saveTextAsset(json, 'json', t.userId, { aiVideoTaskId: t.id, itemId: item.id })
      await prisma.aiVideoAsset.updateMany({ where: { itemId: item.id, direction: 'OUTPUT' }, data: { deletedAt: new Date() } })
      await saveOutput(t, video, 'FINAL_VIDEO', item.id)
      await saveOutput(t, srtMedia, 'NARRATION_SRT', item.id)
      await saveOutput(t, jsonMedia, 'NARRATION_SCRIPT', item.id)
      await prisma.aiVideoProviderAttempt.update({ where: { id: attempt.id }, data: { status: 'SUCCEEDED', finishTime: new Date(), responseSummary: { artifacts: ['final.mp4', 'narration.srt', 'narration_script.json'], scriptSource: written.source } } })
      await prisma.aiVideoTaskItem.update({ where: { id: item.id }, data: { status: 'SUCCEEDED', errorCode: null, errorMessage: null, contentJson: { scriptSource: written.source, lines: written.lines } } })
    } catch (e) {
      console.warn('[aivideo] 火山解说分片产出失败', t.id, item.id, (e as Error).message.split('\n')[0])
      await prisma.aiVideoProviderAttempt.update({ where: { id: attempt.id }, data: { status: 'FAILED', finishTime: new Date(), errorMessage: (e as Error).message.slice(0, 500) } })
      await prisma.aiVideoTaskItem.update({ where: { id: item.id }, data: { status: 'FAILED', errorCode: 'LAS_TASK_FAILED', errorMessage: '解说分片处理失败，可重试此分片。' } })
    }
  }
  const latest = await prisma.aiVideoTaskItem.findMany({ where: { taskId: t.id, itemType: 'VIDEO_SEGMENT' }, orderBy: { itemIndex: 'asc' } })
  const ok = latest.filter(i => i.status === 'SUCCEEDED')
  const failed = latest.filter(i => i.status === 'FAILED' || i.status === 'TIMEOUT')
  const running = latest.length - ok.length - failed.length
  if (running > 0) {
    await prisma.aiVideoTask.updateMany({ where: { id: t.id, status: 'PROVIDER_PROCESSING' }, data: { progress: 40 + Math.floor((45 * (ok.length + failed.length)) / Math.max(1, latest.length)) } })
    return release(t.id, Math.max(500, nextDue))
  }
  if (failed.length) {
    if (ok.length) await finish(t, 'PARTIAL_FAILED', { errorCode: 'SEGMENT_FAILED', errorMessage: '火山解说存在失败分片，可指定失败 Segment 重试' }, ['PROVIDER_PROCESSING', 'TRANSFERRING', 'ASSEMBLING'])
    else await finish(t, 'FAILED', { errorCode: 'LAS_TASK_FAILED', errorMessage: failed[0]!.errorMessage ?? '解说分片处理失败，可重试此分片。' }, ['PROVIDER_PROCESSING', 'TRANSFERRING', 'ASSEMBLING'])
    return
  }
  // 全部成功：转存完成 → 拼接
  if (!await moveTo(t, 'PROVIDER_PROCESSING', 'TRANSFERRING', { stage: 'SEGMENTS_TRANSFERRED', progress: 85 })) return
  if (!await moveTo(t, 'TRANSFERRING', 'ASSEMBLING', { stage: 'ASSEMBLING_SEGMENTS', progress: 90 })) return
  if (latest.length > 1) {
    const assets = await prisma.aiVideoAsset.findMany({ where: { taskId: t.id, itemId: { in: latest.map(i => i.id) }, assetRole: 'FINAL_VIDEO', deletedAt: null } })
    const paths = latest.map(i => localPathOf(assets.find(a => a.itemId === i.id)?.url)).filter((p): p is string => !!p)
    try {
      const fin = await concatVideos(paths, { ownerId: t.userId, meta: { aiVideoTaskId: t.id } })
      await prisma.aiVideoAsset.updateMany({ where: { taskId: t.id, itemId: null, assetRole: 'FINAL_VIDEO' }, data: { deletedAt: new Date() } })
      await saveOutput(t, fin, 'FINAL_VIDEO', null)
    } catch (e) {
      await finish(t, 'FAILED', { errorCode: 'ASSEMBLY_FAILED', errorMessage: '成片拼接失败，请重试。' }, 'ASSEMBLING')
      console.warn('[aivideo] 拼接失败', t.id, (e as Error).message.split('\n')[0])
      return
    }
  }
  await finish(t, 'SUCCEEDED', {}, 'ASSEMBLING')
}
