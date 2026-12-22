import { interactionView } from '../../../../../agent/recreate/runner'

/** 放弃卡片：等同于拒绝全部操作、不回答问题；之后用户可直接发新消息 */
export default defineEventHandler(async event => {
  const user = await requireUser(event, 'putin:recreate:assistant')
  const id = getRouterParam(event, 'id') ?? ''
  const { count } = await prisma.assistantInteraction.updateMany({ where: { id, status: 'pending', run: { userId: user.id } }, data: { status: 'cancelled' } })
  if (!count) throw createError({ statusCode: 409, statusMessage: '卡片已处理' })
  const interaction = await prisma.assistantInteraction.findUniqueOrThrow({ where: { id } })
  await prisma.assistantRun.update({ where: { id: interaction.runId }, data: { status: 'cancelled' } })
  return interactionView(interaction)
})
