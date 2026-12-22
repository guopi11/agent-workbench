import { messageView, requireOwnedThread } from '../../../../../agent/recreate/threads'

/** 向前翻页加载更早的消息 */
export default defineEventHandler(async event => {
  const user = await requireUser(event, 'putin:recreate:assistant')
  const thread = await requireOwnedThread(getRouterParam(event, 'id') ?? '', user)
  const q = getQuery(event)
  const limit = Math.min(100, Number(q.limit) || 30)
  const beforeSeq = q.beforeSeq ? Number(q.beforeSeq) : undefined
  const rows = await prisma.assistantMessage.findMany({
    where: { threadId: thread.id, ...(beforeSeq ? { seq: { lt: beforeSeq } } : {}) },
    orderBy: { seq: 'desc' },
    take: limit + 1
  })
  const hasMore = rows.length > limit
  const messages = rows.slice(0, limit).reverse().map(messageView)
  return { messages, hasMore, nextBeforeSeq: hasMore ? messages[0]!.seq : null }
})
