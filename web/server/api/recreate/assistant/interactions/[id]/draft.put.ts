import { z } from 'zod'
import { interactionView } from '../../../../../agent/recreate/runner'

const schema = z.object({ expectedRevision: z.number().int(), draft: z.record(z.string(), z.unknown()), currentIndex: z.number().int().min(0).optional() })

/** 保存卡片的未提交答案（换页、刷新后可恢复）；revision 不一致返回 409 */
export default defineEventHandler(async event => {
  const user = await requireUser(event, 'putin:recreate:assistant')
  const id = getRouterParam(event, 'id') ?? ''
  const body = await readValidatedBody(event, b => schema.parse(b))
  const { count } = await prisma.assistantInteraction.updateMany({
    where: { id, status: 'pending', revision: body.expectedRevision, run: { userId: user.id } },
    data: { draft: body.draft as never, currentIndex: body.currentIndex ?? 0, revision: { increment: 1 } }
  })
  if (!count) throw createError({ statusCode: 409, statusMessage: '卡片已更新或已处理，请刷新', data: { errorCode: 'revision_conflict' } })
  return interactionView(await prisma.assistantInteraction.findUniqueOrThrow({ where: { id } }))
})
