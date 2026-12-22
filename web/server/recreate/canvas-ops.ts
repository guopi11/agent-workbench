/**
 * 画布操作（原 recreate/canvas/CanvasOpType + RecreateAgentCanvasService）。
 * 用户在页面上的编辑、创作助手的操作、生成结果放置都走这里：读锁定 → 应用 → 版本号 +1 → 写变更记录。
 */
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import {
  CANVAS_LIMITS, allDrafts, allMaterials, findNode,
  type Canvas, type DraftNode, type MaterialNode, type Position, type Production, type ReferenceResource, type ResultNode
} from '#shared/canvas'

export type OpSource = 'user' | 'agent' | 'system'

const pos = z.object({ x: z.number(), y: z.number() })
const params = z.object({
  model: z.string().optional(),
  ratio: z.string().optional(),
  resolution: z.string().optional(),
  count: z.number().int().min(1).max(10).optional(),
  duration: z.number().int().min(1).max(30).optional()
})

export const canvasOpSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('copy.create'), content: z.string().max(CANVAS_LIMITS.maxCopyChars).default(''), purpose: z.string().max(20).optional(), position: pos.optional() }),
  z.object({ type: z.literal('copy.update'), nodeId: z.string(), content: z.string().max(CANVAS_LIMITS.maxCopyChars) }),
  z.object({ type: z.literal('copy.delete'), nodeId: z.string() }),
  z.object({ type: z.literal('material.create'), purpose: z.string().max(20).optional(), assetIds: z.array(z.number().int()).max(CANVAS_LIMITS.maxResourcesPerMaterial).default([]), copyNodeId: z.string().optional(), position: pos.optional() }),
  z.object({ type: z.literal('material.link'), materialNodeId: z.string(), copyNodeId: z.string() }),
  z.object({ type: z.literal('material.unlink'), materialNodeId: z.string() }),
  z.object({ type: z.literal('material.addResources'), materialNodeId: z.string(), assetIds: z.array(z.number().int()).default([]), personActorCodes: z.array(z.string()).default([]) }),
  z.object({ type: z.literal('material.removeResource'), materialNodeId: z.string(), resourceId: z.string() }),
  z.object({ type: z.literal('draft.create'), kind: z.enum(['image', 'video']), purpose: z.string().max(20).optional(), materialNodeId: z.string().optional(), prompt: z.string().max(CANVAS_LIMITS.maxPromptChars).optional(), params: params.optional(), position: pos.optional() }),
  z.object({ type: z.literal('draft.setPrompt'), nodeId: z.string(), prompt: z.string().max(CANVAS_LIMITS.maxPromptChars), params: params.optional() }),
  z.object({ type: z.literal('draft.link'), nodeId: z.string(), materialNodeId: z.string() }),
  z.object({ type: z.literal('draft.unlink'), nodeId: z.string() }),
  z.object({ type: z.literal('node.move'), nodeId: z.string(), position: pos }),
  z.object({ type: z.literal('node.delete'), nodeIds: z.array(z.string()).min(1).max(CANVAS_LIMITS.maxBatchItems) })
])
export type CanvasOp = z.infer<typeof canvasOpSchema>

/** 删除、断开类操作：创作助手执行前必须由用户在确认卡里批准 */
export const DESTRUCTIVE_OPS = new Set(['copy.delete', 'material.unlink', 'material.removeResource', 'draft.unlink', 'node.delete'])

/** 系统内部操作（生成结果放置与状态更新），不对外开放 */
export type SystemOp =
  | { type: 'result.place'; materialNodeId: string; results: Array<Pick<ResultNode, 'id' | 'kind' | 'taskId' | 'prompt' | 'placeholder' | 'purpose'>> }
  | { type: 'result.update'; nodeId: string; patch: Partial<Pick<ResultNode, 'status' | 'url' | 'cover' | 'assetId' | 'failReason'>> }

export interface ApplyResult {
  fromVersion: number
  toVersion: number
  opType: string
  nodeIds: string[]
  canvas: Canvas
}

class OpError extends Error {
  constructor(message: string, readonly statusCode = 400, readonly code = 'invalid_op') {
    super(message)
  }
}

const shortId = (prefix: string) => `${prefix}_${randomUUID().replace(/-/g, '').slice(0, 12)}`

function nextPosition(p: Production, column: number): Position {
  // 新节点按列摆放：文案 0 列、素材组 1 列、草稿 2 列，纵向往下排
  const counts = [p.copies.length, allMaterials(p).length, allDrafts(p).length]
  return { x: 80 + column * 420, y: 80 + (counts[column] ?? 0) * 260 }
}

async function loadAssetResources(userId: number, assetIds: number[]): Promise<ReferenceResource[]> {
  if (!assetIds.length) return []
  const assets = await prisma.personalAsset.findMany({ where: { id: { in: assetIds }, userId } })
  if (assets.length !== new Set(assetIds).size) throw new OpError('部分个人资产不存在或不属于你')
  return assets.map(a => ({ id: shortId('res'), type: a.type as 'image' | 'video', url: a.url, cover: a.cover ?? undefined, name: a.name, assetId: a.id }))
}

async function loadPersonResources(actorCodes: string[]): Promise<ReferenceResource[]> {
  if (!actorCodes.length) return []
  const persons = await prisma.personAsset.findMany({ where: { actorCode: { in: actorCodes } } })
  return persons.flatMap(p => {
    const images = (p.images as Array<{ imageType: string; url: string }>) ?? []
    const first = images.find(i => i.imageType === 'closeup') ?? images[0]
    return first ? [{ id: shortId('res'), type: 'image' as const, url: first.url, name: `${p.roleName}（人物）`, person: { actorCode: p.actorCode, roleName: p.roleName } }] : []
  })
}

function requireMaterial(p: Production, id: string): MaterialNode {
  const ref = findNode(p, id)
  if (!ref || ref.type !== 'material') throw new OpError(`素材组 ${id} 不存在`, 404, 'node_not_found')
  return ref.node
}

function removeDraft(p: Production, nodeId: string): DraftNode | null {
  const idx = p.unboundNodes.findIndex(n => n.id === nodeId)
  if (idx >= 0) return p.unboundNodes.splice(idx, 1)[0]!
  for (const m of allMaterials(p)) {
    const i = m.drafts.findIndex(n => n.id === nodeId)
    if (i >= 0) return m.drafts.splice(i, 1)[0]!
  }
  return null
}

function detachMaterial(p: Production, materialNodeId: string): MaterialNode | null {
  for (const c of p.copies) {
    const i = c.materialNextNodes.findIndex(m => m.materialNodeId === materialNodeId)
    if (i >= 0) return c.materialNextNodes.splice(i, 1)[0]!
  }
  const i = p.unboundMaterials.findIndex(m => m.materialNodeId === materialNodeId)
  return i >= 0 ? p.unboundMaterials.splice(i, 1)[0]! : null
}

async function applyToProduction(p: Production, op: CanvasOp | SystemOp, userId: number, source: OpSource): Promise<string[]> {
  switch (op.type) {
    case 'copy.create': {
      if (p.copies.length >= CANVAS_LIMITS.maxCopies) throw new OpError(`前贴文案最多 ${CANVAS_LIMITS.maxCopies} 个`, 409, 'limit_exceeded')
      p.copySeq += 1
      const node = { copyNodeId: shortId('copy'), label: `文案${p.copySeq}`, purpose: op.purpose, content: op.content, position: op.position ?? nextPosition(p, 0), materialNextNodes: [] }
      p.copies.push(node)
      return [node.copyNodeId]
    }
    case 'copy.update': {
      const ref = findNode(p, op.nodeId)
      if (!ref || ref.type !== 'copy') throw new OpError('前贴文案不存在', 404, 'node_not_found')
      ref.node.content = op.content
      return [op.nodeId]
    }
    case 'copy.delete': {
      const i = p.copies.findIndex(c => c.copyNodeId === op.nodeId)
      if (i < 0) throw new OpError('前贴文案不存在', 404, 'node_not_found')
      // 文案下的素材组不随之删除，转为未连线
      const [copy] = p.copies.splice(i, 1)
      p.unboundMaterials.push(...copy!.materialNextNodes)
      return [op.nodeId]
    }
    case 'material.create': {
      if (!op.copyNodeId && p.unboundMaterials.length >= CANVAS_LIMITS.maxUnboundMaterials) throw new OpError(`未连线素材组最多 ${CANVAS_LIMITS.maxUnboundMaterials} 个`, 409, 'limit_exceeded')
      p.materialSeq += 1
      const node: MaterialNode = {
        materialNodeId: shortId('mat'), label: `素材组${p.materialSeq}`, purpose: op.purpose, position: op.position ?? nextPosition(p, 1),
        referenceResources: await loadAssetResources(userId, op.assetIds), drafts: [], nextGenerateImages: [], nextGenerateVideos: [], imageSeq: 0, videoSeq: 0
      }
      if (op.copyNodeId) {
        const ref = findNode(p, op.copyNodeId)
        if (!ref || ref.type !== 'copy') throw new OpError('前贴文案不存在', 404, 'node_not_found')
        ref.node.materialNextNodes.push(node)
      } else p.unboundMaterials.push(node)
      return [node.materialNodeId]
    }
    case 'material.link': {
      const copy = findNode(p, op.copyNodeId)
      if (!copy || copy.type !== 'copy') throw new OpError('前贴文案不存在', 404, 'node_not_found')
      const m = detachMaterial(p, op.materialNodeId)
      if (!m) throw new OpError('素材组不存在', 404, 'node_not_found')
      copy.node.materialNextNodes.push(m)
      return [op.materialNodeId, op.copyNodeId]
    }
    case 'material.unlink': {
      const m = detachMaterial(p, op.materialNodeId)
      if (!m) throw new OpError('素材组不存在', 404, 'node_not_found')
      p.unboundMaterials.push(m)
      return [op.materialNodeId]
    }
    case 'material.addResources': {
      const m = requireMaterial(p, op.materialNodeId)
      const added = [...(await loadAssetResources(userId, op.assetIds)), ...(await loadPersonResources(op.personActorCodes))]
      if (m.referenceResources.length + added.length > CANVAS_LIMITS.maxResourcesPerMaterial) throw new OpError(`一个素材组最多 ${CANVAS_LIMITS.maxResourcesPerMaterial} 个参考素材`, 409, 'limit_exceeded')
      m.referenceResources.push(...added)
      return [m.materialNodeId]
    }
    case 'material.removeResource': {
      const m = requireMaterial(p, op.materialNodeId)
      m.referenceResources = m.referenceResources.filter(r => r.id !== op.resourceId)
      return [m.materialNodeId]
    }
    case 'draft.create': {
      const seqKey = op.kind === 'image' ? 'imageDraftSeq' : 'videoDraftSeq'
      p[seqKey] += 1
      const node: DraftNode = {
        id: shortId('draft'), kind: op.kind, label: `${op.kind === 'image' ? '图片' : '视频'}草稿${p[seqKey]}`, purpose: op.purpose,
        position: op.position ?? nextPosition(p, 2), status: 'draft', prompt: op.prompt, params: op.params,
        promptSource: source === 'agent' ? 'agent' : 'user', promptUpdatedAt: op.prompt ? Date.now() : undefined
      }
      if (op.materialNodeId) requireMaterial(p, op.materialNodeId).drafts.push(node)
      else {
        if (p.unboundNodes.length >= CANVAS_LIMITS.maxUnboundDrafts) throw new OpError(`未连线草稿最多 ${CANVAS_LIMITS.maxUnboundDrafts} 个`, 409, 'limit_exceeded')
        p.unboundNodes.push(node)
      }
      return [node.id]
    }
    case 'draft.setPrompt': {
      const ref = findNode(p, op.nodeId)
      if (!ref || ref.type !== 'draft') throw new OpError('草稿不存在', 404, 'node_not_found')
      ref.node.prompt = op.prompt
      if (op.params) ref.node.params = { ...ref.node.params, ...op.params }
      ref.node.promptSource = source === 'agent' ? 'agent' : 'user'
      ref.node.promptUpdatedAt = Date.now()
      return [op.nodeId]
    }
    case 'draft.link': {
      const m = requireMaterial(p, op.materialNodeId)
      const d = removeDraft(p, op.nodeId)
      if (!d) throw new OpError('草稿不存在', 404, 'node_not_found')
      m.drafts.push(d)
      return [op.nodeId, op.materialNodeId]
    }
    case 'draft.unlink': {
      const d = removeDraft(p, op.nodeId)
      if (!d) throw new OpError('草稿不存在', 404, 'node_not_found')
      p.unboundNodes.push(d)
      return [op.nodeId]
    }
    case 'node.move': {
      const ref = findNode(p, op.nodeId)
      if (!ref) throw new OpError('节点不存在', 404, 'node_not_found')
      ref.node.position = op.position
      return [op.nodeId]
    }
    case 'node.delete': {
      for (const id of op.nodeIds) {
        const ref = findNode(p, id)
        if (!ref) continue
        if (ref.type === 'copy') await applyToProduction(p, { type: 'copy.delete', nodeId: id }, userId, source)
        else if (ref.type === 'material') detachMaterial(p, id)
        else if (ref.type === 'draft') removeDraft(p, id)
        else {
          const list = ref.node.kind === 'image' ? ref.material.nextGenerateImages : ref.material.nextGenerateVideos
          list.splice(list.indexOf(ref.node), 1)
        }
      }
      return op.nodeIds
    }
    case 'result.place': {
      const m = requireMaterial(p, op.materialNodeId)
      const ids: string[] = []
      for (const r of op.results) {
        const list = r.kind === 'image' ? m.nextGenerateImages : m.nextGenerateVideos
        if (list.some(n => n.id === r.id)) continue // 幂等：补偿任务可能重复放置
        const seq = r.kind === 'image' ? ++m.imageSeq : ++m.videoSeq
        list.push({
          ...r, status: 'queued', label: `${r.kind === 'image' ? '图片' : '视频'}${String(seq).padStart(2, '0')}`,
          position: { x: m.position.x + 380 + (list.length % 3) * 230, y: m.position.y + Math.floor(list.length / 3) * 250 + (r.kind === 'video' ? 260 : 0) }
        })
        ids.push(r.id)
      }
      return ids
    }
    case 'result.update': {
      const ref = findNode(p, op.nodeId)
      if (!ref || ref.type !== 'result') return []
      Object.assign(ref.node, op.patch)
      return [op.nodeId]
    }
  }
}

/**
 * 在一个事务里对项目画布应用操作。
 * baseVersion 传入时做乐观校验：画布已被别人改过则返回 409，调用方需重新读取。
 */
export async function applyCanvasOp(opts: { projectId: number; userId: number; op: CanvasOp | SystemOp; source: OpSource; baseVersion?: number }): Promise<ApplyResult> {
  try {
    return await prisma.$transaction(async tx => {
      const rows = await tx.$queryRawUnsafe<Array<{ canvas: Canvas; canvasVersion: number; userId: number }>>(
        `SELECT canvas, "canvasVersion", "userId" FROM "RecreateProject" WHERE id = $1 FOR UPDATE`, opts.projectId)
      const project = rows[0]
      if (!project) throw new OpError('项目不存在', 404, 'project_not_found')
      if (project.userId !== opts.userId) throw new OpError('只能操作本人创建的项目', 403, 'forbidden')
      if (opts.baseVersion !== undefined && opts.baseVersion !== project.canvasVersion) {
        throw new OpError('画布已被修改，请刷新后重试', 409, 'version_conflict')
      }
      const canvas = project.canvas
      const nodeIds = await applyToProduction(canvas.production, opts.op, opts.userId, opts.source)
      const toVersion = project.canvasVersion + 1
      await tx.recreateProject.update({ where: { id: opts.projectId }, data: { canvas: canvas as never, canvasVersion: toVersion } })
      await tx.canvasChange.create({
        data: { projectId: opts.projectId, fromVersion: project.canvasVersion, toVersion, opType: opts.op.type, source: opts.source, payload: { op: opts.op, nodeIds } as never }
      })
      return { fromVersion: project.canvasVersion, toVersion, opType: opts.op.type, nodeIds, canvas }
    })
  } catch (e) {
    if (e instanceof OpError) throw createError({ statusCode: e.statusCode, statusMessage: e.message, data: { errorCode: e.code } })
    throw e
  }
}

export function isOpError(e: unknown): e is { statusCode: number; statusMessage: string; data?: { errorCode?: string } } {
  return !!e && typeof e === 'object' && 'statusCode' in e && 'statusMessage' in e
}
