/** 删除项目（仅创建人）。软删除：status 置为 deleted，生成记录、导出任务和积分流水保留 */
export default defineEventHandler(async event => {
  const user = await requireUser(event)
  const id = intParam(event, 'id')
  const { count } = await prisma.recreateProject.updateMany({ where: { id, userId: user.id, status: 'active' }, data: { status: 'deleted' } })
  if (!count) throw createError({ statusCode: 404, statusMessage: '项目不存在或不是本人创建' })
  return { ok: true }
})
