/**
 * 创作助手的工具（原 drama-agent 通过 Agent OpenAPI 调 manager 的画布、资产、生成能力）。
 * 迁移后助手与 manager 在同一个服务里，工具直接调用画布操作与生成服务，权限仍按「本人项目」校验。
 */
import { tool } from '@langchain/core/tools'
import type { RunnableConfig } from '@langchain/core/runnables'
import { z } from 'zod'
import { allDrafts, allMaterials, allResults, findNode, CANVAS_LIMITS, type Canvas, type MaterialNode } from '#shared/canvas'
import type { SessionUser } from '../../utils/auth'
import { applyCanvasOp, type CanvasOp } from '../../recreate/canvas-ops'
import { createGenerateTask } from '../../recreate/generate'
import type { AssistantEvent } from './events'

export interface RecreateToolContext {
  user: SessionUser
  projectId: number
  threadId: string
  runId: string
  emit: (e: AssistantEvent) => Promise<unknown>
  /** 投影到消息上的块（任务卡等），由 runner 汇总落库 */
  addBlock: (block: Record<string, unknown>) => void
}

function ctxOf(config?: RunnableConfig): RecreateToolContext {
  const ctx = (config?.configurable as { recreate?: RecreateToolContext } | undefined)?.recreate
  if (!ctx) throw new Error('工具上下文缺失')
  return ctx
}

async function loadCanvas(ctx: RecreateToolContext) {
  const p = await prisma.recreateProject.findFirst({ where: { id: ctx.projectId, userId: ctx.user.id } })
  if (!p) throw new Error('项目不存在或不是本人创建')
  return { canvas: p.canvas as unknown as Canvas, version: p.canvasVersion }
}

/** 执行一个画布操作，并通知前端合并 */
async function runOp(ctx: RecreateToolContext, op: CanvasOp) {
  const r = await applyCanvasOp({ projectId: ctx.projectId, userId: ctx.user.id, op, source: 'agent' })
  await ctx.emit({ type: 'CUSTOM', name: 'canvas.applied', value: { projectId: ctx.projectId, opType: op.type, fromVersion: r.fromVersion, toVersion: r.toVersion, nodeIds: r.nodeIds, source: 'agent' } })
  return r
}

function labelOf(canvas: Canvas, id: string) {
  const ref = findNode(canvas.production, id)
  if (!ref) return id
  return ref.node.label ?? id
}

function describeMaterial(m: MaterialNode) {
  return {
    nodeId: m.materialNodeId, label: m.label, purpose: m.purpose,
    resources: m.referenceResources.map(r => ({ resourceId: r.id, type: r.type, name: r.name })),
    drafts: m.drafts.map(d => ({ nodeId: d.id, label: d.label, kind: d.kind, prompt: d.prompt?.slice(0, 80) })),
    results: [...m.nextGenerateImages, ...m.nextGenerateVideos].map(r => ({ nodeId: r.id, label: r.label, kind: r.kind, status: r.status, failReason: r.failReason }))
  }
}

const opResult = (r: { toVersion: number; nodeIds: string[]; canvas: Canvas }, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ ok: true, canvasVersion: r.toVersion, nodes: r.nodeIds.map(id => ({ nodeId: id, label: labelOf(r.canvas, id) })), ...extra })

// ------------------------------------------------------------------ 读画布

const getCanvasOverview = tool(
  async (_input, config) => {
    const ctx = ctxOf(config)
    const { canvas, version } = await loadCanvas(ctx)
    const p = canvas.production
    return JSON.stringify({
      canvasVersion: version,
      copies: p.copies.map(c => ({ nodeId: c.copyNodeId, label: c.label, purpose: c.purpose, content: c.content.slice(0, 120), materials: c.materialNextNodes.map(describeMaterial) })),
      unboundMaterials: p.unboundMaterials.map(describeMaterial),
      unboundDrafts: p.unboundNodes.map(d => ({ nodeId: d.id, label: d.label, kind: d.kind, prompt: d.prompt?.slice(0, 80) })),
      counts: { copies: p.copies.length, materials: allMaterials(p).length, drafts: allDrafts(p).length, results: allResults(p).length },
      limits: CANVAS_LIMITS
    })
  },
  { name: 'get_canvas_overview', description: '读取当前项目画布概览：前贴文案、素材组（含参考素材、草稿、生成结果）、未连线草稿，以及每个节点的 nodeId。操作画布前先调用它拿到 nodeId。', schema: z.object({}) }
)

const getNodeDetails = tool(
  async ({ nodeIds }, config) => {
    const ctx = ctxOf(config)
    const { canvas } = await loadCanvas(ctx)
    return JSON.stringify(nodeIds.slice(0, CANVAS_LIMITS.maxNodeQueries).map(id => {
      const ref = findNode(canvas.production, id)
      if (!ref) return { nodeId: id, error: '不存在' }
      if (ref.type === 'material') return { type: 'material', ...describeMaterial(ref.node), linkedCopy: ref.copy?.copyNodeId }
      if (ref.type === 'copy') return { type: 'copy', nodeId: id, label: ref.node.label, content: ref.node.content }
      if (ref.type === 'draft') return { type: 'draft', nodeId: id, label: ref.node.label, kind: ref.node.kind, prompt: ref.node.prompt, params: ref.node.params, materialNodeId: ref.material?.materialNodeId }
      return { type: 'result', nodeId: id, label: ref.node.label, kind: ref.node.kind, status: ref.node.status, prompt: ref.node.prompt, failReason: ref.node.failReason, materialNodeId: ref.material.materialNodeId }
    }))
  },
  { name: 'get_node_details', description: '读取指定节点的完整内容（文案全文、草稿提示词与参数、结果状态）。', schema: z.object({ nodeIds: z.array(z.string()).min(1).max(CANVAS_LIMITS.maxNodeQueries) }) }
)

// ------------------------------------------------------------------ 写画布

/** 归一化文案用于判重：去掉空白和标点，只比较文字本身 */
const normalizeCopy = (s: string) => s.replace(/[\s\p{P}\p{S}]/gu, '')

const createCopy = tool(
  async ({ content, purpose }, config) => {
    const ctx = ctxOf(config)
    const { canvas } = await loadCanvas(ctx)
    const key = normalizeCopy(content)
    const dup = key && canvas.production.copies.find(c => normalizeCopy(c.content) === key)
    if (dup) return JSON.stringify({ ok: false, error: `与已有文案 ${dup.copyNodeId}（${dup.label}）内容完全相同，未创建。请换一个切入角度重写，不要重复。` })
    const r = await runOp(ctx, { type: 'copy.create', content, purpose })
    // 给出硬数字：小模型总结时容易把「画布上原有的」算进「本次新建的」，或者少建了还声称完成
    return opResult(r, { copiesOnCanvas: r.canvas.production.copies.length, copiesLimit: CANVAS_LIMITS.maxCopies })
  },
  { name: 'create_copy', description: '新建前贴文案节点（前贴 = 正片前的 3~10 秒引流片段的文案/旁白）。', schema: z.object({ content: z.string().max(CANVAS_LIMITS.maxCopyChars), purpose: z.string().min(1).max(20).describe('用途，1~20 字') }) }
)

const updateCopy = tool(
  async ({ nodeId, content }, config) => {
    const ctx = ctxOf(config)
    const { canvas } = await loadCanvas(ctx)
    const key = normalizeCopy(content)
    const dup = key && canvas.production.copies.find(c => c.copyNodeId !== nodeId && normalizeCopy(c.content) === key)
    if (dup) return JSON.stringify({ ok: false, error: `改完后会和文案 ${dup.copyNodeId}（${dup.label}）内容完全相同，未修改。每条文案要换一个角度，不要改成重复内容。` })
    return opResult(await runOp(ctx, { type: 'copy.update', nodeId, content }))
  },
  { name: 'update_copy', description: '修改前贴文案内容。', schema: z.object({ nodeId: z.string(), content: z.string().max(CANVAS_LIMITS.maxCopyChars) }) }
)

const createMaterialGroup = tool(
  async ({ purpose, assetIds, copyNodeId }, config) => opResult(await runOp(ctxOf(config), { type: 'material.create', purpose, assetIds, copyNodeId })),
  { name: 'create_material_group', description: '新建素材组，可直接放入个人资产（assetIds 来自 list_personal_assets），可连到某个前贴文案下。', schema: z.object({ purpose: z.string().min(1).max(20), assetIds: z.array(z.number().int()).max(CANVAS_LIMITS.maxResourcesPerMaterial).default([]), copyNodeId: z.string().optional() }) }
)

const addResources = tool(
  async ({ materialNodeId, assetIds, personActorCodes }, config) => opResult(await runOp(ctxOf(config), { type: 'material.addResources', materialNodeId, assetIds, personActorCodes })),
  { name: 'add_resources', description: '往素材组里添加参考素材：个人资产（assetIds）或人物公共资产库的人物（personActorCodes，来自 search_person_assets）。', schema: z.object({ materialNodeId: z.string(), assetIds: z.array(z.number().int()).default([]), personActorCodes: z.array(z.string()).default([]) }) }
)

const linkMaterial = tool(
  async ({ materialNodeId, copyNodeId }, config) => opResult(await runOp(ctxOf(config), { type: 'material.link', materialNodeId, copyNodeId })),
  { name: 'link_material', description: '把素材组连到某个前贴文案下。', schema: z.object({ materialNodeId: z.string(), copyNodeId: z.string() }) }
)

/** 助手写的提示词上限（说明里要求 80~300 字）。画布本身允许用户手写到 maxPromptChars */
const AGENT_PROMPT_MAX = Math.min(CANVAS_LIMITS.maxPromptChars, 1000)

/**
 * 去掉提示词里重复出现的短语（按中英文逗号、顿号、句号切分，保留首次出现）。
 * 小模型写长提示词时会陷入「A，B，C，A，B，C…」的循环，原样存下来会让生成结果变差。
 * 没有重复时原样返回。
 */
export function dedupePromptPhrases(prompt: string | undefined) {
  if (!prompt) return prompt
  const parts = prompt.split(/(?<=[，,、。；;])/)
  const seen = new Set<string>()
  const kept: string[] = []
  for (const p of parts) {
    const key = p.replace(/[\s，,、。；;]/g, '')
    if (key && seen.has(key)) continue
    if (key) seen.add(key)
    kept.push(p)
  }
  if (kept.length === parts.length) return prompt
  return kept.join('').replace(/[，,、；;]\s*$/, '').trim()
}

const createDraft = tool(
  async ({ kind, purpose, materialNodeId, prompt, params }, config) => opResult(await runOp(ctxOf(config), { type: 'draft.create', kind, purpose, materialNodeId, prompt: dedupePromptPhrases(prompt), params })),
  { name: 'create_draft', description: '新建生成草稿（图片或视频），可直接写好提示词与参数；连到素材组后才能提交生成。', schema: z.object({
    kind: z.enum(['image', 'video']), purpose: z.string().min(1).max(20), materialNodeId: z.string().optional(),
    prompt: z.string().max(AGENT_PROMPT_MAX).optional().describe('生图/生视频提示词，80~300 字，写清主体、动作、场景、镜头、光线、风格，不要重复堆砌形容词'),
    params: z.object({ model: z.string().optional(), ratio: z.string().optional(), resolution: z.string().optional(), count: z.number().int().min(1).max(10).optional(), duration: z.number().int().optional() }).optional()
  }) }
)

const setDraftPrompt = tool(
  async ({ nodeId, prompt, params }, config) => opResult(await runOp(ctxOf(config), { type: 'draft.setPrompt', nodeId, prompt: dedupePromptPhrases(prompt)!, params })),
  { name: 'set_draft_prompt', description: '修改草稿的提示词和参数。', schema: z.object({
    nodeId: z.string(), prompt: z.string().max(AGENT_PROMPT_MAX),
    params: z.object({ model: z.string().optional(), ratio: z.string().optional(), resolution: z.string().optional(), count: z.number().int().min(1).max(10).optional(), duration: z.number().int().optional() }).optional()
  }) }
)

/** 需要用户确认的写操作：执行前由图的 tools 节点统一 interrupt，用户批准后才真正执行 */
const deleteNodes = tool(
  async ({ nodeIds }, config) => opResult(await runOp(ctxOf(config), { type: 'node.delete', nodeIds })),
  { name: 'delete_nodes', description: '删除画布节点（文案、素材组、草稿、生成结果）。会先请用户确认。', schema: z.object({ nodeIds: z.array(z.string()).min(1).max(CANVAS_LIMITS.maxBatchItems) }) }
)

const unlinkNode = tool(
  async ({ nodeId }, config) => {
    const ctx = ctxOf(config)
    const { canvas } = await loadCanvas(ctx)
    const ref = findNode(canvas.production, nodeId)
    if (!ref || (ref.type !== 'material' && ref.type !== 'draft')) return JSON.stringify({ ok: false, error: '只能断开素材组或草稿' })
    const op: CanvasOp = ref.type === 'material' ? { type: 'material.unlink', materialNodeId: nodeId } : { type: 'draft.unlink', nodeId }
    return opResult(await runOp(ctx, op))
  },
  { name: 'unlink_node', description: '断开素材组与文案、或草稿与素材组的连线。会先请用户确认。', schema: z.object({ nodeId: z.string() }) }
)

// ------------------------------------------------------------------ 资产与模型

const listPersonalAssets = tool(
  async ({ type, keyword }, config) => {
    const ctx = ctxOf(config)
    const rows = await prisma.personalAsset.findMany({
      where: { userId: ctx.user.id, ...(type ? { type } : {}), ...(keyword ? { name: { contains: keyword } } : {}) },
      orderBy: { createdAt: 'desc' }, take: 30, select: { id: true, type: true, name: true, source: true }
    })
    return JSON.stringify({ assets: rows.map(r => ({ assetId: r.id, type: r.type, name: r.name, source: r.source })) })
  },
  { name: 'list_personal_assets', description: '查询用户个人资产库（上传的素材、生成的成品），返回 assetId。', schema: z.object({ type: z.enum(['image', 'video']).optional(), keyword: z.string().optional() }) }
)

const searchPersonAssets = tool(
  async ({ keyword }, config) => {
    const ctx = ctxOf(config)
    const project = await prisma.recreateProject.findUnique({ where: { id: ctx.projectId }, select: { dramaId: true } })
    const rows = await prisma.personAsset.findMany({
      where: { ...(keyword ? { roleName: { contains: keyword } } : {}), ...(project?.dramaId && !keyword ? { dramaId: project.dramaId } : {}) },
      include: { drama: { select: { name: true } } }, take: 20
    })
    return JSON.stringify({ persons: rows.map(p => ({ actorCode: p.actorCode, roleName: p.roleName, drama: p.drama.name })) })
  },
  { name: 'search_person_assets', description: '查询人物公共资产库（剧中角色的定妆照），不传关键词时返回本项目短剧的人物。', schema: z.object({ keyword: z.string().optional() }) }
)

const listModels = tool(
  async () => {
    const rows = await prisma.generateModel.findMany({ where: { enabled: true } })
    return JSON.stringify({ models: rows.map(m => ({ model: m.code, kind: m.kind, name: m.name, pointsPerUnit: m.pointsPerUnit, unit: m.kind === 'video' ? '每秒' : '每张', maxCount: m.maxCount, ratios: m.ratios, resolutions: m.resolutions, durations: m.durations })) })
  },
  { name: 'list_models', description: '查询可用的生图/生视频模型及其比例、分辨率、时长和积分单价。提交生成前先确认模型参数。', schema: z.object({}) }
)

// ------------------------------------------------------------------ 生成

const submitGeneration = tool(
  async (input, config) => {
    const ctx = ctxOf(config)
    try {
      const r = await createGenerateTask(ctx.user.id, { ...input, projectId: ctx.projectId }, 2)
      if (r.canvas) await ctx.emit({ type: 'CUSTOM', name: 'canvas.applied', value: { projectId: ctx.projectId, opType: 'result.place', fromVersion: r.canvas.fromVersion, toVersion: r.canvas.toVersion, nodeIds: r.canvas.nodeIds, source: 'agent' } })
      const card = { taskId: r.taskId, resultIds: r.resultIds, kind: r.kind, model: r.model, params: r.params, prompt: input.prompt, materialNodeId: input.materialNodeId, draftNodeId: input.draftNodeId, cost: r.cost }
      await ctx.emit({ type: 'CUSTOM', name: 'generation.submitted', value: card })
      ctx.addBlock({ type: 'task', ...card })
      return JSON.stringify({ ok: true, taskId: r.taskId, resultNodeIds: r.resultIds, pointsCost: r.cost, note: '已提交，结果会自动出现在画布素材组里，生成需要几秒到几分钟' })
    } catch (e) {
      const err = e as { statusCode?: number; statusMessage?: string; message?: string }
      return JSON.stringify({ ok: false, error: err.statusMessage ?? err.message, httpStatus: err.statusCode })
    }
  },
  { name: 'submit_generation', description: '提交生图或生视频。必须指定素材组（参考素材取自该素材组）、模型、提示词、用途；会扣用户积分，只在用户明确要求生成时调用。', schema: z.object({
    materialNodeId: z.string(), draftNodeId: z.string().optional(),
    kind: z.enum(['image', 'video']), model: z.string(), prompt: z.string().min(1).max(CANVAS_LIMITS.maxPromptChars),
    ratio: z.string().default('9:16'), resolution: z.string().default('1080p'),
    count: z.number().int().min(1).max(10).default(1), duration: z.number().int().optional(),
    purpose: z.string().min(1).max(20)
  }) }
)

const retryGeneration = tool(
  async ({ resultNodeId }, config) => {
    const ctx = ctxOf(config)
    const result = await prisma.generateResult.findFirst({ where: { nodeId: resultNodeId, task: { userId: ctx.user.id, projectId: ctx.projectId } }, include: { task: true } })
    if (!result) return JSON.stringify({ ok: false, error: '结果不存在' })
    if (result.status !== 'failed') return JSON.stringify({ ok: false, error: '只能重试失败的结果' })
    const t = result.task
    const p = t.params as { ratio: string; resolution: string; duration?: number }
    const r = await createGenerateTask(ctx.user.id, { projectId: ctx.projectId, kind: t.kind as 'image' | 'video', model: t.model, prompt: t.prompt.replace('失败测试', ''), ratio: p.ratio, resolution: p.resolution, duration: p.duration, count: 1, materialNodeId: t.materialNodeId!, draftNodeId: t.draftNodeId ?? undefined, purpose: t.purpose ?? '重试' }, 2)
    const card = { taskId: r.taskId, resultIds: r.resultIds, kind: r.kind, model: r.model, params: r.params, prompt: t.prompt, materialNodeId: t.materialNodeId, cost: r.cost }
    await ctx.emit({ type: 'CUSTOM', name: 'generation.submitted', value: card })
    ctx.addBlock({ type: 'task', ...card })
    return JSON.stringify({ ok: true, taskId: r.taskId, resultNodeIds: r.resultIds })
  },
  { name: 'retry_generation', description: '按原参数重新生成一个失败的结果。', schema: z.object({ resultNodeId: z.string() }) }
)

// ------------------------------------------------------------------ 规划与提问

const updateTaskPlan = tool(
  async ({ steps }, config) => {
    const ctx = ctxOf(config)
    await prisma.assistantThread.update({ where: { id: ctx.threadId }, data: { taskPlan: { steps } } })
    await ctx.emit({ type: 'CUSTOM', name: 'task_plan', value: { steps } })
    ctx.addBlock({ type: 'plan', kind: 'task_plan', steps })
    return JSON.stringify({ ok: true })
  },
  { name: 'update_task_plan', description: '多步任务开始前写下计划，并在推进时更新每一步的状态。', schema: z.object({ steps: z.array(z.object({ step: z.string().max(60), status: z.enum(['pending', 'in_progress', 'completed']) })).min(1).max(8) }) }
)

/** 由 tools 节点通过 interrupt 实现：模型调用它时暂停运行、展示问题卡，用户答完后继续 */
const askUser = tool(
  async () => JSON.stringify({ error: 'ask_user 由运行时处理' }),
  { name: 'ask_user', description: '关键信息缺失时向用户提问（一次最多 4 个问题，单选/多选/文字）。不要为可以合理默认的细节提问。', schema: z.object({
    title: z.string().max(40).optional(),
    questions: z.array(z.object({
      id: z.string(), type: z.enum(['single', 'multi', 'text']), tag: z.string().max(8).optional(), title: z.string().max(80),
      options: z.array(z.object({ value: z.string(), label: z.string(), recommended: z.boolean().optional() })).max(8).optional(),
      placeholder: z.string().optional()
    })).min(1).max(4)
  }) }
)

export const recreateTools = [
  getCanvasOverview, getNodeDetails, createCopy, updateCopy, createMaterialGroup, addResources, linkMaterial,
  createDraft, setDraftPrompt, deleteNodes, unlinkNode, listPersonalAssets, searchPersonAssets, listModels,
  submitGeneration, retryGeneration, updateTaskPlan, askUser
]

export const CONFIRM_TOOLS = new Set(['delete_nodes', 'unlink_node'])
export const ASK_TOOL = 'ask_user'

export const RECREATE_TOOL_LABELS: Record<string, string> = {
  get_canvas_overview: '读取画布', get_node_details: '读取节点', create_copy: '新建前贴文案', update_copy: '修改前贴文案',
  create_material_group: '新建素材组', add_resources: '添加参考素材', link_material: '连接素材组', create_draft: '新建草稿',
  set_draft_prompt: '编写提示词', delete_nodes: '删除节点', unlink_node: '断开连线', list_personal_assets: '查询个人资产',
  search_person_assets: '查询人物资产', list_models: '查询模型', submit_generation: '提交生成', retry_generation: '重新生成',
  update_task_plan: '更新计划', ask_user: '向你提问'
}

/** 确认卡里的影响对象预览（原 canvas/ops/preview） */
export async function previewConfirm(projectId: number, userId: number, toolName: string, args: Record<string, unknown>) {
  const p = await prisma.recreateProject.findFirst({ where: { id: projectId, userId } })
  if (!p) return { error: '项目不存在' }
  const canvas = p.canvas as unknown as Canvas
  const ids = toolName === 'delete_nodes' ? ((args.nodeIds as string[]) ?? []) : [String(args.nodeId ?? '')]
  return {
    type: toolName,
    targets: ids.map(id => {
      const ref = findNode(canvas.production, id)
      if (!ref) return { nodeId: id, nodeType: 'unknown', name: '（已不存在）' }
      const thumb = ref.type === 'material' ? ref.node.referenceResources[0]?.url : ref.type === 'result' ? ref.node.url : undefined
      return { nodeId: id, nodeType: ref.type, name: ref.node.label ?? id, thumbnail: thumb ?? null, resourceCount: ref.type === 'material' ? ref.node.referenceResources.length : undefined }
    })
  }
}
