/** 当前用户会话列表（分页，按更新时间倒序） */
export default defineEventHandler(async event => {
  const user = await requireUser(event, 'putin:ai:chat')
  const q = getQuery(event)
  const pageNum = Math.max(1, Number(q.pageNum) || 1)
  const pageSize = Math.min(100, Math.max(1, Number(q.pageSize) || 20))
  const where = { userId: user.id, deletedAt: null }
  const [rows, total] = await Promise.all([
    prisma.aiConversation.findMany({ where, orderBy: { updatedAt: 'desc' }, skip: (pageNum - 1) * pageSize, take: pageSize }),
    prisma.aiConversation.count({ where })
  ])
  return { rows, total }
})
