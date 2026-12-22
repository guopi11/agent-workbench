/** 历史会话：本项目里本人有消息的会话，当前会话排第一，其余按最后消息时间倒序 */
export default defineEventHandler(async event => {
  const user = await requireUser(event, 'putin:recreate:assistant')
  const projectId = intParam(event, 'projectId', 'query')
  const threads = await prisma.assistantThread.findMany({
    where: { projectId, userId: user.id, messages: { some: {} } },
    orderBy: [{ lastMessageAt: 'desc' }],
    take: 50,
    include: { messages: { where: { role: 'user' }, orderBy: { seq: 'asc' }, take: 1, select: { content: true } } }
  })
  const pending = await prisma.assistantInteraction.findMany({ where: { threadId: { in: threads.map(t => t.id) }, status: 'pending' }, select: { threadId: true, type: true } })
  const items = threads.map(t => ({
    threadId: t.id,
    title: t.title ?? t.messages[0]?.content.slice(0, 60) ?? '新会话',
    current: t.status === 'active',
    lastMessageAt: t.lastMessageAt?.toISOString() ?? null,
    pendingInteraction: pending.find(p => p.threadId === t.id)?.type ?? null
  }))
  items.sort((a, b) => Number(b.current) - Number(a.current))
  return { threads: items, nextCursor: null }
})
