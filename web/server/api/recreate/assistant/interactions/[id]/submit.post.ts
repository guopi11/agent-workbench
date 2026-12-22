import { z } from 'zod'
import { startRun } from '../../../../../agent/recreate/runner'

const answer = z.object({ values: z.array(z.string()).optional(), other: z.string().max(500).optional(), text: z.string().max(2000).optional() })
const decision = z.union([
  z.object({ toolCallId: z.string(), answers: z.record(z.string(), answer) }),
  z.object({ toolCallId: z.string(), approved: z.boolean(), note: z.string().max(500).optional() })
])
const schema = z.object({ expectedRevision: z.number().int(), decisions: z.array(decision).min(1).max(20) })

/** 提交问题卡 / 确认卡：开启后续运行，从暂停处继续 */
export default defineEventHandler(async event => {
  const user = await requireUser(event, 'putin:recreate:assistant')
  const id = getRouterParam(event, 'id') ?? ''
  const body = await readValidatedBody(event, b => schema.parse(b))
  const interaction = await prisma.assistantInteraction.findFirst({ where: { id, run: { userId: user.id } } })
  if (!interaction) throw createError({ statusCode: 404, statusMessage: '卡片不存在' })
  const items = interaction.items as Array<{ toolCallId: string }>
  const unknown = body.decisions.filter(d => !items.some(i => i.toolCallId === d.toolCallId))
  if (unknown.length) throw createError({ statusCode: 400, statusMessage: '提交的内容与卡片不匹配' })

  // 条件更新保证只提交一次
  const { count } = await prisma.assistantInteraction.updateMany({
    where: { id, status: 'pending', revision: body.expectedRevision },
    data: { status: 'submitted', results: body.decisions as never, revision: { increment: 1 } }
  })
  if (!count) throw createError({ statusCode: 409, statusMessage: '卡片已更新或已处理，请刷新', data: { errorCode: 'revision_conflict' } })

  const run = await startRun({ user, threadId: interaction.threadId, resume: { decisions: body.decisions, parentRunId: interaction.runId } })
  await prisma.assistantInteraction.update({ where: { id }, data: { resumeRunId: run.runId } })
  return { runId: run.runId, interactionId: id }
})
