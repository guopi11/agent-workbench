import { AIVIDEO_PERM } from '../../../aivideo/api'
import { getTaskDetail } from '../../../aivideo/task-service'

/** 任务详情（GET /api/ai-video/tasks/get?taskId=）：按任务自身能力返回对应详情，owner 隔离 */
export default defineEventHandler(async event => {
  const user = await requireUser(event, AIVIDEO_PERM)
  return getTaskDetail(user.id, getQuery(event).taskId)
})
