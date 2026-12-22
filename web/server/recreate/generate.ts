/**
 * 生图 / 生视频（原 RecreateGenerateService + RecreateGenerateWorker）。
 *
 * 流程：校验参数 → 计算积分 → 事务内冻结积分并建任务与结果 → 结果卡放到画布（放置失败由补偿任务处理）
 *       → 后台 worker 推进：queued → generating → succeeded / failed → 结算或退回积分、成品入个人资产库。
 *
 * 原项目调用 Seedance / 生图接口；这里的生成服务是可替换的 provider，默认 mock：用本机 FFmpeg 生成真实 PNG / mp4
 * （server/utils/media-synth.ts），不依赖任何外部服务，便于离线调试整条链路。提示词包含「失败测试」时模拟失败。
 */
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { findNode, type GenerateKind } from '#shared/canvas'
import { applyCanvasOp } from './canvas-ops'

export const USER_MAX_RUNNING = 8
export const IMAGE_TIMEOUT_MINUTES = 10
export const VIDEO_TIMEOUT_MINUTES = 60

export const generateRequestSchema = z.object({
  projectId: z.number().int().positive(),
  kind: z.enum(['image', 'video']),
  model: z.string().min(1),
  prompt: z.string().trim().min(1, '提示词不能为空').max(18000),
  ratio: z.string().default('9:16'),
  resolution: z.string().default('1080p'),
  count: z.number().int().min(1).max(10).default(1),
  duration: z.number().int().min(1).max(30).optional(),
  materialNodeId: z.string().min(1, '必须指定素材组'),
  draftNodeId: z.string().optional(),
  purpose: z.string().trim().max(20).optional()
})
export type GenerateRequest = z.infer<typeof generateRequestSchema>

export async function createGenerateTask(userId: number, input: GenerateRequest, source: 1 | 2) {
  const model = await prisma.generateModel.findUnique({ where: { code: input.model } })
  if (!model || !model.enabled || model.kind !== input.kind) throw createError({ statusCode: 400, statusMessage: `模型 ${input.model} 不可用于${input.kind === 'image' ? '生图' : '生视频'}` })
  if (input.count > model.maxCount) throw createError({ statusCode: 400, statusMessage: `该模型每次最多生成 ${model.maxCount} 个` })
  if (!model.ratios.includes(input.ratio)) throw createError({ statusCode: 400, statusMessage: `该模型支持的比例：${model.ratios.join(' / ')}` })
  if (!model.resolutions.includes(input.resolution)) throw createError({ statusCode: 400, statusMessage: `该模型支持的分辨率：${model.resolutions.join(' / ')}` })
  const duration = input.kind === 'video' ? input.duration ?? model.durations[0] ?? 5 : undefined
  if (input.kind === 'video' && !model.durations.includes(duration!)) throw createError({ statusCode: 400, statusMessage: `该模型支持的时长：${model.durations.join(' / ')} 秒` })

  const project = await prisma.recreateProject.findFirst({ where: { id: input.projectId, userId, status: 'active' } })
  if (!project) throw createError({ statusCode: 404, statusMessage: '项目不存在或不是本人创建' })
  const canvas = project.canvas as unknown as import('#shared/canvas').Canvas
  const material = findNode(canvas.production, input.materialNodeId)
  if (!material || material.type !== 'material') throw createError({ statusCode: 404, statusMessage: '素材组不存在' })
  if (input.kind === 'video' && !material.node.referenceResources.length) throw createError({ statusCode: 400, statusMessage: '生成视频需要素材组里至少有一张参考图' })

  const running = await prisma.generateResult.count({ where: { task: { userId }, status: { in: ['queued', 'generating'] } } })
  if (running + input.count > USER_MAX_RUNNING) throw createError({ statusCode: 429, statusMessage: `同时生成中的结果最多 ${USER_MAX_RUNNING} 个，请等当前任务完成` })

  const cost = model.pointsPerUnit * input.count * (input.kind === 'video' ? duration! : 1)
  const resultIds = Array.from({ length: input.count }, () => randomUUID())
  const taskId = randomUUID()

  await prisma.$transaction(async tx => {
    // 条件更新扣减，避免并发下透支
    const updated = await tx.user.updateMany({ where: { id: userId, points: { gte: cost } }, data: { points: { decrement: cost } } })
    if (!updated.count) throw createError({ statusCode: 402, statusMessage: `积分不足，本次需要 ${cost} 积分` })
    const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { points: true } })
    await tx.pointsLedger.create({ data: { userId, change: -cost, type: 'freeze', taskId, balanceAfter: user.points, remark: `${model.name} × ${input.count}` } })
    await tx.generateTask.create({
      data: {
        id: taskId, userId, projectId: input.projectId, kind: input.kind, model: input.model, prompt: input.prompt,
        params: { ratio: input.ratio, resolution: input.resolution, count: input.count, duration }, source, purpose: input.purpose,
        materialNodeId: input.materialNodeId, draftNodeId: input.draftNodeId, pointsFrozen: cost,
        results: { create: resultIds.map(id => ({ id, nodeId: id })) }
      }
    })
  })

  // 立即把「生成中」卡片放到画布；失败不回滚任务，由补偿任务重试放置
  const placeholder = material.node.referenceResources.find(r => r.type === 'image')?.url
  let placed: Awaited<ReturnType<typeof applyCanvasOp>> | null = null
  try {
    placed = await applyCanvasOp({
      projectId: input.projectId, userId, source: source === 2 ? 'agent' : 'user',
      op: { type: 'result.place', materialNodeId: input.materialNodeId, results: resultIds.map(id => ({ id, kind: input.kind as GenerateKind, taskId, prompt: input.prompt.slice(0, 500), placeholder, purpose: input.purpose })) }
    })
    await prisma.generateResult.updateMany({ where: { taskId }, data: { placed: true } })
  } catch (e) {
    console.warn('[generate] place failed, will be compensated', e)
  }
  return { taskId, resultIds, kind: input.kind, model: input.model, cost, params: { ratio: input.ratio, resolution: input.resolution, count: input.count, duration }, canvas: placed }
}

// ------------------------------------------------------------------ 后台推进（由 server/plugins/generate-worker.ts 定时调用）

const MOCK_IMAGE_MS = [3000, 7000]
const MOCK_VIDEO_MS = [8000, 15000]
/** 按结果 ID 算出固定的模拟耗时，同一个结果每次判断都一致 */
function mockDuration(id: string, [a, b]: number[]) {
  let h = 0
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return a! + (h % (b! - a!))
}

export async function tickGenerateWorker() {
  // 1. queued → generating（SKIP LOCKED：多实例时不会重复领取）
  // 时间由应用传入，不用数据库 now()：列是不带时区的 timestamp，Prisma 按 UTC 读写，
  // 数据库时区不是 UTC 时（如 Asia/Shanghai）now() 会差出 8 小时，任务永远判不到完成
  const claimed = await prisma.$queryRawUnsafe<Array<{ id: string }>>(
    `UPDATE "GenerateResult" SET status = 'generating', "startedAt" = $1, attempts = attempts + 1
      WHERE id IN (SELECT id FROM "GenerateResult" WHERE status = 'queued' AND placed = true ORDER BY "createdAt" LIMIT 10 FOR UPDATE SKIP LOCKED)
      RETURNING id`, new Date())
  for (const r of claimed) await updateResultNode(r.id, { status: 'generating' })

  // 2. generating 到达模拟完成时间 → succeeded / failed
  const generating = await prisma.generateResult.findMany({ where: { status: 'generating' }, include: { task: true }, take: 50 })
  const now = Date.now()
  for (const r of generating) {
    const elapsed = now - (r.startedAt?.getTime() ?? now)
    const timeoutMs = (r.task.kind === 'video' ? VIDEO_TIMEOUT_MINUTES : IMAGE_TIMEOUT_MINUTES) * 60_000
    if (elapsed > timeoutMs) { await finishResult(r.id, { ok: false, reason: '生成超时，积分已退回' }); continue }
    const need = mockDuration(r.id, r.task.kind === 'video' ? MOCK_VIDEO_MS : MOCK_IMAGE_MS)
    if (elapsed < need) continue
    if (r.task.prompt.includes('失败测试')) await finishResult(r.id, { ok: false, reason: '模拟失败：提示词包含「失败测试」，积分已退回' })
    else await finishResult(r.id, { ok: true })
  }

  // 3. 补偿放置：提交后画布放置失败的结果（原 RecreateAgentPlacementTask）
  const unplaced = await prisma.generateResult.findMany({ where: { placed: false, createdAt: { lt: new Date(now - 30_000) } }, include: { task: true }, take: 20 })
  for (const r of unplaced) {
    try {
      await applyCanvasOp({
        projectId: r.task.projectId, userId: r.task.userId, source: 'system',
        op: { type: 'result.place', materialNodeId: r.task.materialNodeId!, results: [{ id: r.nodeId, kind: r.task.kind as GenerateKind, taskId: r.taskId, prompt: r.task.prompt.slice(0, 500) }] }
      })
      await prisma.generateResult.update({ where: { id: r.id }, data: { placed: true } })
    } catch (e) {
      // 素材组已被删除等无法放置的情况：判失败并退回积分，避免一直占着批次
      await prisma.generateResult.update({ where: { id: r.id }, data: { placed: true } })
      await finishResult(r.id, { ok: false, reason: '画布上的素材组已不存在，无法放置结果，积分已退回' })
      console.warn('[generate] compensation failed', r.id, e)
    }
  }
}

async function finishResult(resultId: string, outcome: { ok: true } | { ok: false; reason: string }) {
  const r = await prisma.generateResult.findUnique({ where: { id: resultId }, include: { task: true } })
  if (!r || r.status === 'succeeded' || r.status === 'failed') return
  const unitCost = Math.round(r.task.pointsFrozen / Math.max(1, (r.task.params as { count?: number }).count ?? 1))
  if (outcome.ok) {
    const params = r.task.params as { ratio?: string; resolution?: string; duration?: number }
    const { url, cover, durationSec } = await produceMockMedia(r.id, r.task.userId, r.task.kind as GenerateKind, r.task.prompt, params, r.task.purpose)
    // 生成媒体要 1~3 秒，期间可能已被别的实例处理（或超时判失败）：只在仍是 generating 时落结果
    const still = await prisma.generateResult.count({ where: { id: r.id, status: 'generating' } })
    if (!still) return
    const asset = await prisma.personalAsset.create({
      data: { userId: r.task.userId, type: r.task.kind, name: `${r.task.purpose || 'AI生成'}-${r.id.slice(0, 6)}`, url, cover: r.task.kind === 'video' ? cover : null, durationSec, source: 'generated' }
    })
    await prisma.$transaction([
      prisma.generateResult.update({ where: { id: r.id }, data: { status: 'succeeded', url, cover, assetId: asset.id, finishedAt: new Date() } }),
      prisma.pointsLedger.create({ data: { userId: r.task.userId, change: 0, type: 'settle', taskId: r.taskId, balanceAfter: (await prisma.user.findUniqueOrThrow({ where: { id: r.task.userId } })).points, remark: `结算 ${unitCost} 积分` } })
    ])
    await updateResultNode(r.id, { status: 'succeeded', url, cover, assetId: asset.id })
  } else {
    await prisma.$transaction(async tx => {
      await tx.generateResult.update({ where: { id: r.id }, data: { status: 'failed', failReason: outcome.reason, finishedAt: new Date() } })
      const u = await tx.user.update({ where: { id: r.task.userId }, data: { points: { increment: unitCost } } })
      await tx.pointsLedger.create({ data: { userId: r.task.userId, change: unitCost, type: 'refund', taskId: r.taskId, balanceAfter: u.points, remark: outcome.reason } })
    })
    await updateResultNode(r.id, { status: 'failed', failReason: outcome.reason })
  }
  const left = await prisma.generateResult.count({ where: { taskId: r.taskId, status: { in: ['queued', 'generating'] } } })
  if (!left) await prisma.generateTask.update({ where: { id: r.taskId }, data: { status: 'finished' } })
}

// ------------------------------------------------------------------ mock 成品：真实 PNG / mp4（server/utils/media-synth.ts）

const SHORT_SIDE: Record<string, number> = { '720p': 720, '1080p': 1080, '2k': 1440 }

/** 按比例与分辨率算成品尺寸（短边 = 分辨率，偶数像素）：9:16 + 720p → 720×1280，16:9 + 1080p → 1920×1080 */
export function mockMediaSize(ratio = '9:16', resolution = '1080p') {
  const short = SHORT_SIDE[resolution] ?? 1080
  const [a, b] = ratio.split(':').map(Number) as [number, number]
  const even = (n: number) => Math.round(n / 2) * 2
  if (!a || !b) return { width: even(short * 9 / 16), height: short }
  return a <= b ? { width: short, height: even(short * b / a) } : { width: even(short * a / b), height: short }
}

/** 从提示词切出几句短句当台词（每句 ≤ 16 字） */
export function linesFromPrompt(prompt: string, max: number): string[] {
  const parts = prompt.split(/[，。！？；、,.!?;\n]+/).map(s => s.trim()).filter(s => s.length >= 2)
  return parts.slice(0, Math.max(1, max)).map(s => (s.length > 16 ? `${s.slice(0, 15)}…` : s))
}

/**
 * 生成 mock 成品并写 MediaFile：图片 PNG；视频 mp4（时长 = 任务参数 duration，带可分离的人声 / 音乐与台词字幕）+ 第 1 秒封面。
 * FFmpeg 不可用时退回旧的 SVG 占位图，保证链路不断。
 */
async function produceMockMedia(resultId: string, userId: number, kind: GenerateKind, prompt: string, params: { ratio?: string; resolution?: string; duration?: number }, purpose?: string | null) {
  const size = mockMediaSize(params.ratio, params.resolution)
  const title = purpose || 'AI 生成'
  const subtitle = prompt.replace(/\s+/g, ' ').slice(0, 40)
  try {
    if (kind === 'image') {
      const m = await synthImage({ ...size, title, subtitle }, { ownerId: userId, source: 'generated', meta: { generateResultId: resultId } })
      return { url: m.url, cover: m.url, durationSec: null }
    }
    const durationSec = params.duration ?? 5
    const v = await synthVideo({ ...size, durationSec, title, subtitle, voiceLines: linesFromPrompt(prompt, Math.max(2, Math.floor(durationSec / 2.5))) }, { ownerId: userId, source: 'generated', meta: { generateResultId: resultId } })
    const c = await extractCover(v.url, { ownerId: userId, meta: { videoId: v.id } })
    return { url: v.url, cover: c.url, durationSec }
  } catch (e) {
    console.warn('[generate] 生成 mock 媒体失败，退回 SVG 占位图', resultId, (e as Error).message.split('\n')[0])
    const url = `/mock-media/${resultId}.svg?kind=${kind}`
    return { url, cover: url, durationSec: kind === 'video' ? params.duration ?? null : null }
  }
}

async function updateResultNode(resultId: string, patch: Record<string, unknown>) {
  const r = await prisma.generateResult.findUnique({ where: { id: resultId }, include: { task: true } })
  if (!r) return
  try {
    await applyCanvasOp({ projectId: r.task.projectId, userId: r.task.userId, source: 'system', op: { type: 'result.update', nodeId: r.nodeId, patch: patch as never } })
  } catch (e) {
    console.warn('[generate] update node failed', resultId, e)
  }
}
