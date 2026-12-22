import { requireOwnedThread, threadSnapshot } from '../../../../../agent/recreate/threads'

/** 切换到历史会话：它成为当前会话，原当前会话归档；当前会话有进行中的回复时返回 409 */
export default defineEventHandler(async event => {
  const user = await requireUser(event, 'putin:recreate:assistant')
  const thread = await requireOwnedThread(getRouterParam(event, 'id') ?? '', user)
  const running = await prisma.assistantRun.findFirst({ where: { thread: { projectId: thread.projectId, userId: user.id, status: 'active' }, status: { in: ['queued', 'running'] } } })
  if (running) throw createError({ statusCode: 409, statusMessage: '助手正在回复，请等待或先停止', data: { errorCode: 'run_in_progress' } })
  await prisma.$transaction([
    prisma.assistantThread.updateMany({ where: { projectId: thread.projectId, userId: user.id, status: 'active' }, data: { status: 'archived' } }),
    prisma.assistantThread.update({ where: { id: thread.id }, data: { status: 'active' } })
  ])
  return threadSnapshot(thread.id)
})
