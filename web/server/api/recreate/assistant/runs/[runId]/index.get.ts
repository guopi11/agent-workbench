/** 运行状态 */
export default defineEventHandler(async event => {
  const user = await requireUser(event, 'putin:recreate:assistant')
  const run = await prisma.assistantRun.findFirst({ where: { id: getRouterParam(event, 'runId') ?? '', userId: user.id } })
  if (!run) throw createError({ statusCode: 404, statusMessage: '运行不存在' })
  return { runId: run.id, threadId: run.threadId, status: run.status, lastSeq: run.lastSeq, parentRunId: run.parentRunId, rootRunId: run.rootRunId, error: run.error, cancelRequested: run.cancelRequested }
})
