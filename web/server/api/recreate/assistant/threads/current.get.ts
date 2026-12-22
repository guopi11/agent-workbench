import { getOrCreateCurrentThread, requireOwnedProject, threadSnapshot } from '../../../../agent/recreate/threads'

/** 打开项目时取当前会话快照（消息、进行中的运行、待处理卡片） */
export default defineEventHandler(async event => {
  const user = await requireUser(event, 'putin:recreate:assistant')
  const projectId = intParam(event, 'projectId', 'query')
  await requireOwnedProject(projectId, user)
  const thread = await getOrCreateCurrentThread(projectId, user)
  return threadSnapshot(thread.id)
})
