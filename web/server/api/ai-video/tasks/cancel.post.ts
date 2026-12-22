import { AIVIDEO_PERM } from '../../../aivideo/api'
import { bad } from '../../../aivideo/common'
import { cancelTask } from '../../../aivideo/task-service'

/** 取消任务（POST /api/ai-video/tasks/cancel，{ taskId }）：QUEUED / PREPARING 取消会退额度，已结束的任务返回 409 */
export default defineEventHandler(async event => {
  const user = await requireUser(event, AIVIDEO_PERM)
  await rateLimit(event, 'aivideo-cancel', 60, 60)
  let body: unknown
  try { body = await readBody(event) } catch { return bad('请求体不是合法的 JSON') }
  return cancelTask(user.id, (body as { taskId?: unknown } | null)?.taskId)
})
