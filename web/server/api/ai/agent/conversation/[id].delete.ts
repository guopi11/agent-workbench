/** 删除会话（软删除） */
export default defineEventHandler(async event => {
  const user = await requireUser(event, 'putin:ai:chat')
  const id = intParam(event, 'id')
  const { count } = await prisma.aiConversation.updateMany({ where: { id, userId: user.id, deletedAt: null }, data: { deletedAt: new Date() } })
  if (!count) throw createError({ statusCode: 404, statusMessage: '会话不存在或无权访问' })
  return { ok: true }
})
