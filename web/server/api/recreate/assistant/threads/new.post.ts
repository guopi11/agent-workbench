import { z } from 'zod'
import { requireOwnedProject, threadSnapshot } from '../../../../agent/recreate/threads'

const schema = z.object({ projectId: z.coerce.number().int().positive() })

/** 新建会话：原当前会话归档 */
export default defineEventHandler(async event => {
  const user = await requireUser(event, 'putin:recreate:assistant')
  const { projectId } = await readValidatedBody(event, b => schema.parse(b))
  await requireOwnedProject(projectId, user)
  const running = await prisma.assistantRun.findFirst({ where: { thread: { projectId, userId: user.id, status: 'active' }, status: { in: ['queued', 'running'] } } })
  if (running) throw createError({ statusCode: 409, statusMessage: '助手正在回复，请等待或先停止', data: { errorCode: 'run_in_progress' } })
  await prisma.assistantThread.updateMany({ where: { projectId, userId: user.id, status: 'active' }, data: { status: 'archived' } })
  const thread = await prisma.assistantThread.create({ data: { projectId, userId: user.id } })
  return threadSnapshot(thread.id)
})
