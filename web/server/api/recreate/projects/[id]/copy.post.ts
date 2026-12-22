import { emptyCanvas, type Canvas, type MaterialNode } from '#shared/canvas'
import { canReadProject } from '../../../../recreate/project-view'

/** 复制出来的素材组只保留已成功的结果：其余结果属于原项目的生成任务，在新项目里没有对应任务 */
function cloneMaterial(m: MaterialNode): MaterialNode {
  const copy = structuredClone(m)
  const keep = <T extends { status: string; taskId: string }>(list: T[]) => list.filter(r => r.status === 'succeeded').map(r => ({ ...r, taskId: '' }))
  copy.nextGenerateImages = keep(copy.nextGenerateImages)
  copy.nextGenerateVideos = keep(copy.nextGenerateVideos)
  return copy
}

/**
 * 复制项目：本人、同设计组成员、管理员都可以复制可见的项目，新项目归调用人。
 * 复制画布内容（文案、素材组、草稿、已成功的结果），不复制生成任务、积分记录和助手会话。
 */
export default defineEventHandler(async event => {
  const user = await requireUser(event)
  const id = intParam(event, 'id')
  const source = await prisma.recreateProject.findFirst({ where: { id, status: 'active' } })
  if (!source || !(await canReadProject(user, source.userId))) throw createError({ statusCode: 404, statusMessage: '项目不存在或无权查看' })

  const from = (source.canvas as unknown as Canvas | null)?.production
  const canvas = emptyCanvas()
  if (from) {
    const to = canvas.production
    to.copySeq = from.copySeq
    to.materialSeq = from.materialSeq
    to.imageDraftSeq = from.imageDraftSeq
    to.videoDraftSeq = from.videoDraftSeq
    to.copies = from.copies.map(c => ({ ...structuredClone(c), materialNextNodes: c.materialNextNodes.map(cloneMaterial) }))
    to.unboundMaterials = from.unboundMaterials.map(cloneMaterial)
    to.unboundNodes = structuredClone(from.unboundNodes)
  }

  const created = await prisma.recreateProject.create({
    data: {
      userId: user.id,
      name: `${source.name} 副本`.slice(0, 60),
      dramaId: source.dramaId,
      description: source.description,
      canvas: canvas as never,
      sourceProjectId: source.id
    }
  })
  return { id: created.id, name: created.name }
})
