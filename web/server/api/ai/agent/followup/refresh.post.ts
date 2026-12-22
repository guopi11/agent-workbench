import { z } from 'zod'
import { generateFollowUps } from '../../../../agent/copilot/chat-service'

const schema = z.object({ messageId: z.number().int().positive() })

/** 追问建议「换一换」：用轻量用途重新生成，失败时返回静态兜底 */
export default defineEventHandler(async event => {
  const user = await requireUser(event, 'putin:ai:chat')
  await rateLimit(event, 'copilot-followup', 30, 60)
  const { messageId } = await readValidatedBody(event, b => schema.parse(b))
  const answer = await prisma.aiMessage.findFirst({ where: { id: messageId, role: 'assistant', conversation: { userId: user.id } } })
  if (!answer) throw createError({ statusCode: 404, statusMessage: '消息不存在或无权访问' })
  const question = await prisma.aiMessage.findFirst({
    where: { conversationId: answer.conversationId, role: 'user', id: { lt: answer.id } },
    orderBy: { id: 'desc' }
  })
  const followUps = await generateFollowUps(question?.content ?? '', answer.content)
  return { followUps }
})
