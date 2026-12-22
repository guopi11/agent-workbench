/** 生成任务详情（含每个结果的状态） */
export default defineEventHandler(async event => {
  const user = await requireUser(event)
  const id = getRouterParam(event, 'id') ?? ''
  const task = await prisma.generateTask.findFirst({ where: { id, userId: user.id }, include: { results: { orderBy: { createdAt: 'asc' } } } })
  if (!task) throw createError({ statusCode: 404, statusMessage: '任务不存在' })
  return task
})
