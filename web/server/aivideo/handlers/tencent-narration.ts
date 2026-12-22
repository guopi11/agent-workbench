/**
 * TENCENT_NARRATION（mock）：脚本模式先生成 UTF-8 TXT（NARRATION_SCRIPT_INPUT）；
 * SUBMITTING_MPS_DIRECT(15) → WAITING_MPS(35) → VERIFYING_COS_OUTPUT(75) → SUCCEEDED。
 * 产物：一个 FINAL_VIDEO，时长 = narrationTimeLimit 或输入时长之和（未知按 60 秒，mock 上限 180 秒）；
 * 解说词：脚本模式取脚本句子，自动模式由本地 Qwen 写（失败用模板）；有本地输入时取第 1 集画面作背景。
 */
import { randomUUID } from 'node:crypto'
import { MOCK_DURATION_MS, TENCENT_NARRATION_LIMITS } from '#shared/aivideo'
import { mockDuration, mockShouldFail, safeDecode } from '../common'
import { saveTextAsset, withFrame } from '../media'
import type { ResolvedMediaInput } from '../resolve'
import type { TencentPayload } from '../schemas'
import { createAttempt, finish, localPathOf, moveTo, release, saveOutput, snapshotOf, splitSentences, type TaskRow } from './common'
import { writeNarrationLines } from './narration-writer'

type Snap = TencentPayload & { inputs: ResolvedMediaInput[] }

export async function handleTencent(t: TaskRow) {
  const s = snapshotOf<Snap>(t)
  if (t.status === 'QUEUED') {
    if (await moveTo(t, 'QUEUED', 'PREPARING', { stage: 'PREPARING', progress: 5 })) return release(t.id, 0)
    return
  }
  if (t.status === 'PREPARING') {
    let scriptUrl: string | null = null
    if (s.mode === 'script' && s.scriptText) {
      const txt = await saveTextAsset(s.scriptText, 'txt', t.userId, { aiVideoTaskId: t.id })
      const a = await prisma.aiVideoAsset.create({ data: { userId: t.userId, taskId: t.id, direction: 'INPUT', assetRole: 'NARRATION_SCRIPT_INPUT', storageType: 'LOCAL', url: txt.url, mediaFileId: txt.id, mediaType: 'TEXT', format: 'txt', sizeBytes: BigInt(txt.sizeBytes) } })
      scriptUrl = a.url
    }
    if (!await moveTo(t, 'PREPARING', 'SUBMITTING', { stage: 'SUBMITTING_MPS_DIRECT', progress: 15, actualModel: 'mock-mps-template-35' })) return
    const intent = `tencent-narration:${t.id}:1`
    await createAttempt(t, {
      operation: 'SHORT_DRAMA_NARRATION', attemptNo: 1, intent, providerTaskId: `mock-mps-${randomUUID()}`, dueInMs: mockDuration(`tn-${t.id}`, MOCK_DURATION_MS.TENCENT_NARRATION),
      requestSummary: {
        Definition: 35, SessionId: intent, inputs: s.inputs.map(i => i.url), reel: { scriptUrls: scriptUrl ? [scriptUrl] : [], requirements: s.requirements, language: s.outputLanguage, voiceId: s.voiceId, speed: s.speed, narrationTimeLimit: s.narrationTimeLimit, unordered: s.unordered, onlyNarration: s.onlyNarration },
        eraseParam: { eraseOff: s.eraseOriginalSubtitle ? 0 : 1 }
      }
    })
    if (await moveTo(t, 'SUBMITTING', 'PROVIDER_PROCESSING', { stage: 'WAITING_MPS', progress: 35 })) return release(t.id, 1000)
    return
  }
  if (t.status !== 'PROVIDER_PROCESSING') return
  const attempt = await prisma.aiVideoProviderAttempt.findFirst({ where: { taskId: t.id, operation: 'SHORT_DRAMA_NARRATION' }, orderBy: { attemptNo: 'desc' } })
  if (!attempt) { await finish(t, 'FAILED', { errorCode: 'MPS_ATTEMPT_MISSING', errorMessage: '腾讯解说任务状态异常，请重新创建。' }); return }
  const elapsed = Date.now() - t.createdAt.getTime()
  if (elapsed > TENCENT_NARRATION_LIMITS.taskTimeoutSeconds * 1000) { await finish(t, 'TIMEOUT', { errorCode: 'MPS_TIMEOUT', errorMessage: '腾讯解说处理超时，请重新创建。' }); return }
  const left = (attempt.dueAt?.getTime() ?? 0) - Date.now()
  if (left > 0) return release(t.id, Math.min(2000, left))
  const fail = mockShouldFail([s.requirements, s.scriptText, ...s.inputs.map(i => safeDecode(i.url))], attempt.attemptNo)
  if (fail) {
    await prisma.aiVideoProviderAttempt.update({ where: { id: attempt.id }, data: { status: 'FAILED', finishTime: new Date(), errorCode: 'ReelRejected' } })
    await finish(t, 'FAILED', { errorCode: 'ReelRejected', errorMessage: `视频或解说内容未通过审核（模拟：输入包含「${fail === 'always' ? '失败测试' : '失败一次'}」）` })
    return
  }
  await prisma.aiVideoProviderAttempt.update({ where: { id: attempt.id }, data: { status: 'SUCCEEDED', finishTime: new Date(), responseSummary: { ReelTask: [{ Status: 'SUCCESS' }] } } })
  if (!await moveTo(t, 'PROVIDER_PROCESSING', 'TRANSFERRING', { stage: 'VERIFYING_COS_OUTPUT', progress: 75 })) return
  const totalMs = s.inputs.reduce((a, i) => a + (i.durationMs ?? 0), 0)
  const durationSec = Math.max(10, Math.min(180, s.narrationTimeLimit ?? (totalMs ? Math.round(totalMs / 1000) : 60)))
  let lines: string[]
  let source = 'script'
  if (s.mode === 'script' && s.scriptText) lines = splitSentences(s.scriptText, Math.max(3, Math.round(durationSec / 4)))
  else {
    const w = await writeNarrationLines({ language: s.outputLanguage, lineCount: Math.round(durationSec / 5), requirements: s.requirements })
    lines = w.lines
    source = w.source
  }
  const first = s.inputs[0]
  const W = first?.width && first.height ? first.width - (first.width % 2) : 720
  const H = first?.width && first.height ? first.height - (first.height % 2) : 1280
  const local = localPathOf(first?.url)
  const opts = { width: W, height: H, durationSec, title: `腾讯解说（模拟）· ${s.inputs.length} 集`, subtitle: `${s.outputLanguage === 'zh' ? '中文' : 'English'} · ${s.onlyNarration ? '纯解说' : '高光集锦'} · 语速 ${s.speed}`, voiceLines: lines }
  const save = { ownerId: t.userId, source: 'aivideo' as const, meta: { aiVideoTaskId: t.id, scriptSource: source } }
  const media = local ? await withFrame(local, 1, jpg => synthVideo({ ...opts, backgroundImage: jpg }, save)) : await synthVideo(opts, save)
  const asset = await saveOutput(t, media, 'FINAL_VIDEO')
  const warnings = elapsed > TENCENT_NARRATION_LIMITS.slowWarningSeconds * 1000 ? ['腾讯 MPS 处理耗时已超过 60 分钟'] : undefined
  if (!await finish(t, 'SUCCEEDED', { warnings }, 'TRANSFERRING')) await prisma.aiVideoAsset.update({ where: { id: asset.id }, data: { deletedAt: new Date() } })
}
