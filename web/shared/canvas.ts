/**
 * 二创画布数据结构（前后端共用）。对应原 derivative-work/types/AiProduction.ts 的 schemaVersion 3，按功能简化：
 * - 前贴文案 copies[]，每个文案下挂若干素材组 materialNextNodes[]
 * - 未连线的素材组 unboundMaterials[]、未连线的草稿 unboundNodes[]
 * - 素材组内：参考素材 referenceResources[]、已连线草稿 drafts[]、生成结果 nextGenerateImages/Videos[]
 */
export type Position = { x: number; y: number }
export type GenerateKind = 'image' | 'video'
export type ResultStatus = 'queued' | 'generating' | 'succeeded' | 'failed'

export interface NodeNameFields {
  /** 编号：文案N / 素材组N / 图片草稿N / 视频草稿N / 图片NN，由服务端分配 */
  label?: string
  /** 用途（由创作助手或用户填写） */
  purpose?: string
}

export interface ReferenceResource {
  id: string
  type: 'image' | 'video'
  url: string
  name?: string
  cover?: string
  assetId?: number
  /** 来自人物公共资产库时的人物信息 */
  person?: { actorCode: string; roleName: string }
}

export interface DraftParams {
  model?: string
  ratio?: string
  resolution?: string
  count?: number
  duration?: number
}

export interface DraftNode extends NodeNameFields {
  id: string
  kind: GenerateKind
  position: Position
  status: 'draft'
  prompt?: string
  params?: DraftParams
  promptSource?: 'user' | 'agent'
  promptUpdatedAt?: number
}

export interface ResultNode extends NodeNameFields {
  id: string
  kind: GenerateKind
  position: Position
  status: ResultStatus
  taskId: string
  url?: string
  cover?: string
  placeholder?: string
  assetId?: number
  failReason?: string
  prompt?: string
}

export interface MaterialNode extends NodeNameFields {
  materialNodeId: string
  position: Position
  referenceResources: ReferenceResource[]
  drafts: DraftNode[]
  nextGenerateImages: ResultNode[]
  nextGenerateVideos: ResultNode[]
  imageSeq: number
  videoSeq: number
}

export interface CopyNode extends NodeNameFields {
  copyNodeId: string
  content: string
  position: Position
  materialNextNodes: MaterialNode[]
}

export interface Production {
  copySeq: number
  materialSeq: number
  imageDraftSeq: number
  videoDraftSeq: number
  copies: CopyNode[]
  unboundMaterials: MaterialNode[]
  unboundNodes: DraftNode[]
}

export interface Canvas {
  schemaVersion: 3
  production: Production
}

export const CANVAS_LIMITS = {
  maxCopies: 5,
  maxUnboundMaterials: 5,
  maxUnboundDrafts: 5,
  maxCopyChars: 500,
  maxPromptChars: 18000,
  maxNodeQueries: 20,
  maxBatchItems: 50,
  maxResourcesPerMaterial: 9
} as const

export function emptyCanvas(): Canvas {
  return {
    schemaVersion: 3,
    production: { copySeq: 0, materialSeq: 0, imageDraftSeq: 0, videoDraftSeq: 0, copies: [], unboundMaterials: [], unboundNodes: [] }
  }
}

/** 所有素材组（含已连线到文案下的） */
export function allMaterials(p: Production): MaterialNode[] {
  return [...p.copies.flatMap(c => c.materialNextNodes), ...p.unboundMaterials]
}

export function allDrafts(p: Production): DraftNode[] {
  return [...p.unboundNodes, ...allMaterials(p).flatMap(m => m.drafts)]
}

export function allResults(p: Production): ResultNode[] {
  return allMaterials(p).flatMap(m => [...m.nextGenerateImages, ...m.nextGenerateVideos])
}

export type CanvasNodeRef =
  | { type: 'copy'; node: CopyNode }
  | { type: 'material'; node: MaterialNode; copy?: CopyNode }
  | { type: 'draft'; node: DraftNode; material?: MaterialNode }
  | { type: 'result'; node: ResultNode; material: MaterialNode }

export function findNode(p: Production, nodeId: string): CanvasNodeRef | null {
  for (const c of p.copies) {
    if (c.copyNodeId === nodeId) return { type: 'copy', node: c }
  }
  for (const c of p.copies) {
    for (const m of c.materialNextNodes) {
      const r = findInMaterial(m, nodeId, c)
      if (r) return r
    }
  }
  for (const m of p.unboundMaterials) {
    const r = findInMaterial(m, nodeId)
    if (r) return r
  }
  const d = p.unboundNodes.find(n => n.id === nodeId)
  return d ? { type: 'draft', node: d } : null
}

function findInMaterial(m: MaterialNode, nodeId: string, copy?: CopyNode): CanvasNodeRef | null {
  if (m.materialNodeId === nodeId) return { type: 'material', node: m, copy }
  const d = m.drafts.find(n => n.id === nodeId)
  if (d) return { type: 'draft', node: d, material: m }
  const r = [...m.nextGenerateImages, ...m.nextGenerateVideos].find(n => n.id === nodeId)
  if (r) return { type: 'result', node: r, material: m }
  return null
}
