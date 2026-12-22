/** 单会话消息（含赞踩回显；历史数据卡片不带 previewToken，查看时走 /preview/by-message） */
export default defineEventHandler(async event => {
  const user = await requireUser(event, 'putin:ai:chat')
  const id = intParam(event, 'id')
  const conversation = await prisma.aiConversation.findFirst({ where: { id, userId: user.id, deletedAt: null } })
  if (!conversation) throw createError({ statusCode: 404, statusMessage: '会话不存在或无权访问' })
  const messages = await prisma.aiMessage.findMany({
    where: { conversationId: id },
    orderBy: { id: 'asc' },
    include: { feedbacks: { where: { userId: user.id } } }
  })
  return {
    conversation,
    messages: messages.map(m => {
      const votes = m.feedbacks
      const overall = votes.find(f => f.cardId === '')
      const tableVotes = Object.fromEntries(votes.filter(f => f.cardId).map(f => [f.cardId, f.helpful]))
      return {
        id: m.id,
        role: m.role,
        content: m.content,
        reasoning: m.reasoning,
        imageUrls: m.imageUrls,
        toolTrace: m.toolTrace,
        dataCards: m.dataCards,
        status: m.status,
        createTime: m.createdAt,
        helpful: overall?.helpful ?? null,
        tableVotes
      }
    })
  }
})
