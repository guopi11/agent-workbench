/**
 * 二创导出任务服务：创建（校验 + 幂等）、分页、详情、确认入库 / 退回、取消入库、批量下载链接。
 * 渲染本身在 render/worker.ts；这里只管任务表和入库。状态迁移一律 updateMany({ where: { id, status: from } }) 检查 count（CAS）。
 *
 * 可见范围：本人 + 同设计组（OptimizerGroup 相同）创建的任务；管理员不限。
 */
import { z } from 'zod'
import { Prisma, type ExportTask } from '../generated/prisma/client'
import type { SessionUser } from '../utils/auth'
import {
  CONFIRM_MESSAGES, EXPORT_MESSAGES, EXPORT_STATUS_TEXT, MATERIAL_TAGS, PRODUCT_LINE_ALIAS,
  type BatchDownloadUrlsResp, type ExportCancelConfirmResp, type ExportConfirmResp, type ExportReturnResp, type ExportStatus,
  type ExportTaskDetail, type ExportTaskRow, type PageResp, type RecreateExportCreateResp, type RecreateExportSubmitReq, type RenderStage, type TransitionType
} from '../../shared/lightedit'
import { exportSubmitSchema, TRANSITION_KEY_SET, zodMessage, type ExportSubmitInput } from './export-schema'
import { fail, visibleCreatorIds } from './http'
import { isAcceptableUrl, probeSource, resolveSource } from './media-src'
import { bizDay, bizDayStart, bizParts, clamp, isUniqueViolation, newExportTaskNo, round } from './util'

// ------------------------------------------------------------------ 请求 schema（接口层用）

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式应为 yyyy-MM-dd').optional().or(z.literal('').transform(() => undefined))
const text = (max: number) => z.string().trim().max(max).optional().or(z.literal('').transform(() => undefined))

export const exportPageSchema = z.object({
  pageNum: z.number().int().min(1).max(100000).optional().default(1),
  pageSize: z.number().int().min(1).max(100).optional().default(10),
  exportStatus: z.number().int().min(0).max(5).optional(),
  exportStatuses: z.array(z.number().int().min(0).max(5)).max(6).optional(),
  shortPlayName: text(100),
  shortPlayCode: text(40),
  createBy: text(60),
  startDate: day,
  endDate: day,
  recreateProjectId: z.number().int().positive().optional()
})

export const exportConfirmSchema = z.discriminatedUnion('actionType', [
  z.object({
    exportTaskId: z.number().int().positive(),
    actionType: z.literal(1),
    materialName: z.string().max(200).optional().default(''),
    productLines: z.array(z.string().max(40)).max(20).optional().default([]),
    materialTag: z.string().max(20).optional().default(''),
    languageCode: z.string().max(16).optional()
  }),
  z.object({ exportTaskId: z.number().int().positive(), actionType: z.literal(2) })
])
export type ExportConfirmInput = z.infer<typeof exportConfirmSchema>

export const batchDownloadSchema = z.object({ ids: z.array(z.number().int().positive()).min(1, '请选择要下载的任务').max(100) })

// ------------------------------------------------------------------ 内部工具

async function languageNames(): Promise<Map<string, string>> {
  const rows = await prisma.language.findMany({ select: { code: true, name: true } })
  return new Map(rows.map(r => [r.code, r.name]))
}

function snapshotOf(t: ExportTask): { materialIds: number[]; productLines: string[]; appIds: number[] } | null {
  const s = t.confirmSnapshot as { materialIds?: number[]; productLines?: string[]; appIds?: number[] } | null
  return s ? { materialIds: s.materialIds ?? [], productLines: s.productLines ?? [], appIds: s.appIds ?? [] } : null
}

function rowOf(t: ExportTask, langs: Map<string, string>): ExportTaskRow {
  const status = t.status as ExportStatus
  const hasResult = status === 2 || status === 4
  const languageName = t.languageCode ? (langs.get(t.languageCode) ?? null) : null
  const materialIds = snapshotOf(t)?.materialIds ?? []
  return {
    id: t.id,
    taskNo: t.taskNo,
    taskTitle: t.taskTitle || [t.shortPlayCode, t.shortPlayName, languageName].filter(Boolean).join(' '),
    shortPlayCode: t.shortPlayCode,
    shortPlayName: t.shortPlayName,
    segmentCount: t.segmentCount,
    exportStatus: status,
    exportStatusText: EXPORT_STATUS_TEXT[status] ?? String(status),
    progress: t.progress,
    renderStage: (t.renderStage as RenderStage | null) ?? null,
    createBy: t.createBy,
    createById: t.createById,
    createTime: t.createdAt.toISOString(),
    materialName: status === 4 ? t.materialName : null,
    materialId: materialIds[0] ?? null,
    materialIds,
    productLines: status === 4 ? t.productLines : [],
    languageCode: t.languageCode,
    languageName,
    materialTag: status === 4 ? t.materialTag : null,
    recreateProjectId: t.recreateProjectId,
    videoUrl: hasResult ? t.resultVideoUrl : null,
    coverUrl: hasResult ? t.resultCoverUrl : null,
    errorMessage: status === 3 ? t.errorMessage : null
  }
}

/** 退回重做 / 详情返回的完整提交请求（含 editorState） */
function requestOf(t: ExportTask): RecreateExportSubmitReq {
  return {
    ...(t.request as object),
    ...(t.editorState ? { editorState: t.editorState } : {}),
    ...(t.fontStyleJson ? { fontStyleJson: t.fontStyleJson } : {})
  } as unknown as RecreateExportSubmitReq
}

/** 读任务并检查可见范围；不存在或不可见一律报「导出任务不存在」 */
async function loadVisible(user: SessionUser, id: number): Promise<ExportTask> {
  const task = await prisma.exportTask.findFirst({ where: { id, source: 'recreate' } })
  if (!task) return fail(404, CONFIRM_MESSAGES.notFound)
  const ids = await visibleCreatorIds(user)
  if (ids && !ids.includes(task.createById)) return fail(404, CONFIRM_MESSAGES.notFound)
  return task
}

// ------------------------------------------------------------------ 创建

type SegmentInput = ExportSubmitInput['segmentRanges'][number]

async function normalizeSegments(segments: SegmentInput[], dramaId: number): Promise<Array<Record<string, unknown>>> {
  if (!segments.length) return fail(400, EXPORT_MESSAGES.emptySegments)
  const out: Array<Record<string, unknown>> = []
  for (let i = 0; i < segments.length; i++) {
    const s = segments[i]!
    const n = i + 1
    const sourceType = s.sourceType || 'episode'
    if (!['episode', 'project', 'placed'].includes(sourceType)) return fail(400, EXPORT_MESSAGES.segmentSource(n, s.sourceType ?? ''))
    if (!(s.startTime >= 0 && s.endTime > s.startTime)) return fail(400, EXPORT_MESSAGES.segmentTime(n))
    let url = (s.videoUrl || '').trim()
    let episodeNum = s.episodeNum
    if (sourceType === 'episode') {
      if (!url) {
        const ep = await prisma.dramaEpisode.findUnique({ where: { dramaId_episodeNum: { dramaId, episodeNum } } })
        url = ep?.videoUrl ?? ''
      }
    } else {
      // project / placed 没有集号；清空避免下游按集号覆盖地址
      episodeNum = 0
    }
    if (!url || !isAcceptableUrl(url)) return fail(400, EXPORT_MESSAGES.segmentUrl(n))
    const src = resolveSource(url)
    if (!src) return fail(400, EXPORT_MESSAGES.segmentUrl(n))
    if (src.kind === 'local') {
      let durMs: number | null = null
      try { durMs = (await probeSource(src)).durationMs } catch { return fail(400, EXPORT_MESSAGES.segmentUrl(n)) }
      if (durMs && s.endTime > durMs / 1000 + 0.5) return fail(400, EXPORT_MESSAGES.segmentOverflow(n))
    }
    const isLast = i === segments.length - 1
    const transitionType = !isLast && s.transitionType && TRANSITION_KEY_SET.has(s.transitionType) ? (s.transitionType as TransitionType) : undefined
    out.push({
      ...s,
      episodeNum,
      sourceType,
      videoUrl: url,
      startTime: round(s.startTime),
      endTime: round(s.endTime),
      transitionType,
      transitionDuration: transitionType ? clamp(s.transitionDuration ?? 0.5, 0.2, 3) : undefined
    })
  }
  return out
}

/** 图片 / 音频 / 模糊：时间范围合法，地址可读 */
function checkOverlays(req: ExportSubmitInput) {
  req.pictures.forEach((p, i) => {
    if (!(p.endTime > p.startTime)) fail(400, `第${i + 1}个图片贴片起止时间不合法`)
    if (!isAcceptableUrl(p.url) || !resolveSource(p.url)) fail(400, `第${i + 1}个图片贴片的地址无效或文件不存在`)
  })
  req.bgmList.forEach((b, i) => {
    if (!(b.duration > 0)) fail(400, `第${i + 1}条音频时长不合法`)
    if (!isAcceptableUrl(b.audioUrl) || !resolveSource(b.audioUrl)) fail(400, `第${i + 1}条音频的地址无效或文件不存在`)
  })
  req.mosaics.forEach((m, i) => {
    if (!(m.endTime > m.startTime)) fail(400, `第${i + 1}个模糊区域起止时间不合法`)
  })
}

export async function createExport(user: SessionUser, raw: unknown): Promise<RecreateExportCreateResp> {
  const parsed = exportSubmitSchema.safeParse(raw ?? {})
  if (!parsed.success) return fail(400, zodMessage(parsed.error))
  const req = parsed.data

  // 防重复提交：同一用户 + clientRequestId 只建一个任务
  const existing = await prisma.exportTask.findUnique({ where: { createById_clientRequestId: { createById: user.id, clientRequestId: req.clientRequestId } } })
  if (existing) return { id: existing.id, taskNo: existing.taskNo, status: existing.status as ExportStatus }

  const project = await prisma.recreateProject.findFirst({ where: { id: req.recreateProjectId, userId: user.id }, include: { drama: true } })
  if (!project) return fail(404, EXPORT_MESSAGES.projectNotOwned)
  if (!project.drama) return fail(400, EXPORT_MESSAGES.projectNoDrama)
  const drama = project.drama

  const segmentRanges = await normalizeSegments(req.segmentRanges, drama.id)
  checkOverlays(req)

  const { editorState, fontStyleJson, ...rest } = req
  const stored = { ...rest, segmentRanges, dramaId: String(drama.id) }
  const now = new Date()

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const task = await prisma.exportTask.create({
        data: {
          taskNo: newExportTaskNo(now),
          source: 'recreate',
          recreateProjectId: project.id,
          dramaId: drama.id,
          shortPlayCode: drama.code,
          shortPlayName: drama.name,
          segmentCount: segmentRanges.length,
          status: 0,
          request: stored as unknown as Prisma.InputJsonValue,
          editorState: editorState as unknown as Prisma.InputJsonValue,
          fontStyleJson: fontStyleJson ?? null,
          outputWidth: req.resolution.width,
          outputHeight: req.resolution.height,
          clientRequestId: req.clientRequestId,
          renderStage: 'queued',
          exportTime: now,
          createBy: user.nickname,
          createById: user.id
        }
      })
      return { id: task.id, taskNo: task.taskNo, status: task.status as ExportStatus }
    } catch (e) {
      if (!isUniqueViolation(e)) throw e
      // clientRequestId 并发重复：返回已有任务；否则是 taskNo 撞号，重试
      const dup = await prisma.exportTask.findUnique({ where: { createById_clientRequestId: { createById: user.id, clientRequestId: req.clientRequestId } } })
      if (dup) return { id: dup.id, taskNo: dup.taskNo, status: dup.status as ExportStatus }
    }
  }
  return fail(500, '创建导出任务失败，请稍后重试')
}

// ------------------------------------------------------------------ 列表与详情

export async function pageExports(user: SessionUser, q: z.infer<typeof exportPageSchema>): Promise<PageResp<ExportTaskRow>> {
  const where: Prisma.ExportTaskWhereInput = { source: 'recreate' }
  const ids = await visibleCreatorIds(user)
  if (ids) where.createById = { in: ids }
  const statuses = q.exportStatuses?.length ? q.exportStatuses : q.exportStatus !== undefined ? [q.exportStatus] : []
  if (statuses.length) where.status = { in: statuses }
  if (q.shortPlayName) where.shortPlayName = { contains: q.shortPlayName, mode: 'insensitive' }
  if (q.shortPlayCode) where.shortPlayCode = { contains: q.shortPlayCode, mode: 'insensitive' }
  if (q.createBy) where.createBy = { contains: q.createBy, mode: 'insensitive' }
  if (q.recreateProjectId) where.recreateProjectId = q.recreateProjectId

  // 日期按北京时间；都没传且没按项目查时默认近 7 天
  let start = q.startDate ? bizDayStart(q.startDate) : null
  let end = q.endDate ? bizDayStart(q.endDate) : null
  if (!q.startDate && !q.endDate && !q.recreateProjectId) start = bizDayStart(bizDay(-6))
  if (end) end = new Date(end.getTime() + 86_400_000)
  if (start || end) where.createdAt = { ...(start ? { gte: start } : {}), ...(end ? { lt: end } : {}) }

  const [total, rows, langs] = await Promise.all([
    prisma.exportTask.count({ where }),
    prisma.exportTask.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (q.pageNum - 1) * q.pageSize, take: q.pageSize }),
    languageNames()
  ])
  return { rows: rows.map(r => rowOf(r, langs)), total }
}

/** 默认素材名：{剧编码}_{语言}_FB_{设计师}_{MMdd}_srsf-own_ec-{序号}-ztec；序号 = 同前缀已有名称数 + 1（含取消入库保留的名称，所以会跳号） */
export async function defaultMaterialName(user: SessionUser, task: ExportTask): Promise<string> {
  const drama = task.dramaId ? await prisma.drama.findUnique({ where: { id: task.dramaId }, select: { language: true } }) : null
  const lang = drama?.language || 'en'
  const designer = user.optimizerCode || user.username
  const p = bizParts()
  const prefix = `${task.shortPlayCode}_${lang}_FB_${designer}_${p.MM}${p.dd}`
  const [a, b] = await Promise.all([
    prisma.exportTask.findMany({ where: { materialName: { startsWith: prefix } }, select: { materialName: true } }),
    prisma.material.findMany({ where: { name: { startsWith: prefix } }, select: { name: true } })
  ])
  const names = new Set<string>([...a.map(x => x.materialName!), ...b.map(x => x.name)])
  return `${prefix}_srsf-own_ec-${names.size + 1}-ztec`
}

export async function getExportDetail(user: SessionUser, id: number): Promise<ExportTaskDetail> {
  const task = await loadVisible(user, id)
  const langs = await languageNames()
  const project = task.recreateProjectId ? await prisma.recreateProject.findUnique({ where: { id: task.recreateProjectId }, select: { userId: true } }) : null
  const status = task.status as ExportStatus
  return {
    ...rowOf(task, langs),
    resultVideoUrl: task.resultVideoUrl,
    resultCoverUrl: task.resultCoverUrl,
    resultMeta: (task.resultMeta ?? null) as ExportTaskDetail['resultMeta'],
    defaultMaterialName: status === 4 && task.materialName ? task.materialName : await defaultMaterialName(user, task),
    canReturn: status === 2 && project?.userId === user.id,
    canCancelConfirm: status === 4 && task.confirmedById === user.id,
    request: requestOf(task)
  }
}

// ------------------------------------------------------------------ 确认入库 / 退回

/** 产品线：去重、dramacove → dramadrop（已有 dramadrop 时丢弃）、必须是可选且启用的产品线 */
async function normalizeProductLines(input: string[]): Promise<{ codes: string[]; appIds: number[] }> {
  const wanted = [...new Set(input.map(s => s.trim().toLowerCase()).filter(Boolean))]
  if (!wanted.length) return fail(400, CONFIRM_MESSAGES.productLineRequired)
  const codes = [...new Set(wanted.map(c => PRODUCT_LINE_ALIAS[c] ?? c))]
  const rows = await prisma.productLine.findMany({ where: { code: { in: codes }, enabled: true, confirmSelectable: true } })
  const byCode = new Map(rows.map(r => [r.code, r]))
  for (const c of codes) if (!byCode.has(c)) return fail(400, `产品线不支持: ${c}`)
  return { codes, appIds: codes.map(c => byCode.get(c)!.appId) }
}

/** 素材名第 3 段是渠道（fb / tt / snap / gg），不认识的按 fb */
function channelOfName(name: string): string {
  const t = (name.split('_')[2] ?? '').toLowerCase()
  if (t === 'tt' || t === 'tiktok') return 'tt'
  if (t === 'snap' || t === 'snapchat') return 'snap'
  if (t === 'gg' || t === 'google') return 'gg'
  return 'fb'
}

export async function confirmExport(user: SessionUser, body: ExportConfirmInput): Promise<ExportConfirmResp | ExportReturnResp> {
  const task = await loadVisible(user, body.exportTaskId)
  if (body.actionType === 2) return returnTask(user, task)
  return confirmTask(user, task, body)
}

async function confirmTask(user: SessionUser, task: ExportTask, body: Extract<ExportConfirmInput, { actionType: 1 }>): Promise<ExportConfirmResp> {
  if (task.status !== 2) return fail(400, CONFIRM_MESSAGES.wrongStatus)
  const name = body.materialName.trim()
  if (!name) return fail(400, CONFIRM_MESSAGES.nameRequired)
  if (!/ztec/i.test(name)) return fail(400, CONFIRM_MESSAGES.nameNeedZtec)
  if (!body.materialTag) return fail(400, CONFIRM_MESSAGES.tagRequired)
  if (!MATERIAL_TAGS.some(t => t.value === body.materialTag)) return fail(400, `细分标签不支持: ${body.materialTag}`)
  const { codes, appIds } = await normalizeProductLines(body.productLines)
  if (!task.resultVideoUrl) return fail(400, CONFIRM_MESSAGES.noResult)
  if (!task.dramaId) return fail(400, EXPORT_MESSAGES.projectNoDrama)

  let languageCode = body.languageCode?.trim() || null
  if (languageCode) {
    const lang = await prisma.language.findUnique({ where: { code: languageCode } })
    if (!lang) return fail(400, `语言不支持: ${languageCode}`)
  } else {
    languageCode = (await prisma.drama.findUnique({ where: { id: task.dramaId }, select: { language: true } }))?.language ?? null
  }

  const meta = (task.resultMeta ?? {}) as { width?: number; height?: number; durationMs?: number; sizeBytes?: number; md5?: string }
  const now = new Date()
  const p = bizParts(now)
  // 一次入库只写一行 Material，productLines / appIds 存全部产品线；同一事务里完成，不会半成功
  const materialId = await prisma.$transaction(async tx => {
    const [sameTask, sameMaterial] = await Promise.all([
      tx.exportTask.findFirst({ where: { materialName: name, id: { not: task.id } }, select: { id: true } }),
      tx.material.findFirst({ where: { name, deletedAt: null }, select: { id: true } })
    ])
    if (sameTask || sameMaterial) fail(400, CONFIRM_MESSAGES.nameExists(name))

    const cas = await tx.exportTask.updateMany({
      where: { id: task.id, status: 2 },
      data: { status: 4, materialName: name, materialTag: body.materialTag, productLines: codes, languageCode, confirmedById: user.id, completeTime: now }
    })
    if (!cas.count) fail(400, CONFIRM_MESSAGES.wrongStatus)

    const material = await tx.material.create({
      data: {
        code: `EC${p.yyyy}${p.MM}${p.dd}${p.HH}${p.mm}${p.ss}${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
        name,
        dramaId: task.dramaId!,
        designerId: task.createById,
        type: 'video',
        durationSec: meta.durationMs ? Math.round(meta.durationMs / 1000) : null,
        coverUrl: task.resultCoverUrl,
        videoUrl: task.resultVideoUrl,
        mediaFileId: task.resultMediaId,
        durationMs: meta.durationMs ?? null,
        width: meta.width ?? null,
        height: meta.height ?? null,
        sizeBytes: meta.sizeBytes ? BigInt(Math.round(meta.sizeBytes)) : null,
        fileMd5: meta.md5 ?? null,
        source: 'recreate',
        productLines: codes,
        appIds,
        channel: channelOfName(name),
        materialTag: body.materialTag,
        languageCode,
        exportTaskId: task.id,
        createdById: user.id,
        remark: `二创导出入库，任务编号:${task.taskNo}`
      }
    })
    await tx.exportTask.update({
      where: { id: task.id },
      data: { confirmSnapshot: { materialIds: [material.id], productLines: codes, appIds, confirmedById: user.id, confirmedAt: now.toISOString() } }
    })
    return material.id
  })
  return { exportTaskId: task.id, exportStatus: 4, materialIds: [materialId], materialName: name }
}

async function returnTask(user: SessionUser, task: ExportTask): Promise<ExportReturnResp> {
  if (task.status !== 2) return fail(400, CONFIRM_MESSAGES.wrongStatus)
  const project = task.recreateProjectId ? await prisma.recreateProject.findUnique({ where: { id: task.recreateProjectId }, select: { userId: true } }) : null
  if (!project || project.userId !== user.id) return fail(403, '只能退回本人项目里的任务')
  const cas = await prisma.exportTask.updateMany({ where: { id: task.id, status: 2 }, data: { status: 5, returnedAt: new Date() } })
  if (!cas.count) return fail(400, CONFIRM_MESSAGES.wrongStatus)
  return { exportTaskId: task.id, exportStatus: 5, request: requestOf(task), recreateProjectId: task.recreateProjectId, shortPlayName: task.shortPlayName }
}

export async function cancelConfirm(user: SessionUser, id: number): Promise<ExportCancelConfirmResp> {
  const task = await loadVisible(user, id)
  if (task.status !== 4) return fail(400, CONFIRM_MESSAGES.cancelWrongStatus)
  if (task.confirmedById !== user.id) return fail(403, CONFIRM_MESSAGES.cancelNotOwner)
  const now = new Date()
  await prisma.$transaction(async tx => {
    const cas = await tx.exportTask.updateMany({
      where: { id: task.id, status: 4 },
      data: { status: 2, confirmSnapshot: Prisma.DbNull, productLines: [], confirmedById: null, completeTime: task.renderFinishedAt ?? now }
    })
    if (!cas.count) fail(400, CONFIRM_MESSAGES.cancelWrongStatus)
    // 软删入库的素材；ExportTask.materialName 保留（参与默认名序号与查重）
    await tx.material.updateMany({ where: { exportTaskId: task.id, deletedAt: null }, data: { deletedAt: now } })
  })
  return { exportTaskId: task.id, exportStatus: 2 }
}

export async function batchDownloadUrls(user: SessionUser, ids: number[]): Promise<BatchDownloadUrlsResp> {
  const visible = await visibleCreatorIds(user)
  const rows = await prisma.exportTask.findMany({
    where: { id: { in: ids }, source: 'recreate', status: 2, resultVideoUrl: { not: null }, ...(visible ? { createById: { in: visible } } : {}) },
    orderBy: { id: 'asc' }
  })
  return { urls: rows.map(r => ({ id: r.id, url: r.resultVideoUrl!, name: `${r.shortPlayName ?? r.shortPlayCode}_${r.taskNo}.mp4` })) }
}
