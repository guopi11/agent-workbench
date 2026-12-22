import { z } from 'zod'

const schema = z.object({
  messageId: z.number().int().positive(),
  helpful: z.union([z.literal(0), z.literal(1)]).nullable().optional(),
  reason: z.string().max(200).optional(),
  cardId: z.string().max(32).optional(),
  /** 行为流水：copy / export / regenerate / followup，不计入赞踩 */
  action: z.string().max(32).optional()
})

/** 赞踩（每人每条一票，可带卡片 ID 与不满意原因）与行为流水 */
export default defineEventHandler(async event => {
  const user = await requireUser(event, 'putin:ai:chat')
  await rateLimit(event, 'copilot-feedback', 100, 60)
  const body = await readValidatedBody(event, b => schema.parse(b))
  const message = await prisma.aiMessage.findFirst({ where: { id: body.messageId, conversation: { userId: user.id } } })
  if (!message) throw createError({ statusCode: 404, statusMessage: '消息不存在或无权访问' })

  if (body.action) {
    await prisma.aiTrackEvent.create({ data: { userId: user.id, event: `feedback_${body.action}`, props: { messageId: body.messageId, cardId: body.cardId } } })
    return { ok: true }
  }
  const cardId = body.cardId ?? ''
  await prisma.aiFeedback.upsert({
    where: { messageId_userId_cardId: { messageId: body.messageId, userId: user.id, cardId } },
    create: { messageId: body.messageId, userId: user.id, cardId, helpful: body.helpful ?? null, reason: body.reason },
    update: { helpful: body.helpful ?? null, reason: body.reason }
  })
  return { ok: true }
})
