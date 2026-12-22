/** 二创项目列表：只列本人项目，可按名称、短剧筛选 */
export default defineEventHandler(async event => {
  const user = await requireUser(event)
  const q = getQuery(event)
  const keyword = typeof q.keyword === 'string' ? q.keyword.trim() : ''
  const projects = await prisma.recreateProject.findMany({
    where: { userId: user.id, status: 'active', ...(keyword ? { name: { contains: keyword, mode: 'insensitive' as const } } : {}) },
    orderBy: { updatedAt: 'desc' },
    include: { drama: { select: { code: true, name: true } }, _count: { select: { tasks: true } } }
  })
  return projects.map(p => {
    const prod = (p.canvas as { production?: { copies?: unknown[]; unboundMaterials?: unknown[] } }).production
    return {
      id: p.id, name: p.name, description: p.description, drama: p.drama, canvasVersion: p.canvasVersion,
      updatedAt: p.updatedAt, taskCount: p._count.tasks, copyCount: prod?.copies?.length ?? 0
    }
  })
})
