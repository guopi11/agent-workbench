import { startRun } from '../../../../../agent/recreate/runner'

/** 重试失败的运行：从最后一个检查点继续执行 */
export default defineEventHandler(async event => {
  const user = await requireUser(event, 'putin:recreate:assistant')
  const run = await prisma.assistantRun.findFirst({ where: { id: getRouterParam(event, 'runId') ?? '', userId: user.id } })
  if (!run) throw createError({ statusCode: 404, statusMessage: '运行不存在' })
  if (run.status !== 'failed' && run.status !== 'interrupted') throw createError({ statusCode: 409, statusMessage: '只能重试失败的运行', data: { errorCode: 'not_retryable' } })
  return startRun({ user, threadId: run.threadId, retryOf: run.id })
})
