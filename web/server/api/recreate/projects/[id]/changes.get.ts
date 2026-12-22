import { canReadProject } from '../../../../recreate/project-view'

/**
 * 画布变更补拉（创建人与同组只读查看者都可用）：前端带当前版本号轮询，有新版本时返回最新画布与这段时间的变更列表。
 * 变更记录保留 30 天，更早的版本直接整块返回画布（gone=true）。
 */
export default defineEventHandler(async event => {
  const user = await requireUser(event)
  const projectId = intParam(event, 'id')
  const after = Math.max(0, Number(getQuery(event).after) || 0)
  const project = await prisma.recreateProject.findFirst({ where: { id: projectId, status: 'active' }, select: { canvas: true, canvasVersion: true, userId: true } })
  if (!project || !(await canReadProject(user, project.userId))) throw createError({ statusCode: 404, statusMessage: '项目不存在或无权查看' })
  if (project.canvasVersion <= after) return { version: project.canvasVersion, changed: false }
  const changes = await prisma.canvasChange.findMany({
    where: { projectId, toVersion: { gt: after } },
    orderBy: { toVersion: 'asc' },
    take: 200,
    select: { toVersion: true, opType: true, source: true, payload: true, createdAt: true }
  })
  const gone = !changes.length || changes[0]!.toVersion !== after + 1
  return { version: project.canvasVersion, changed: true, gone, canvas: project.canvas, changes: changes.map(c => ({ ...c, nodeIds: (c.payload as { nodeIds?: string[] }).nodeIds ?? [] })) }
})
