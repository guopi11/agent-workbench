import { AIVIDEO_PERM } from '../../../../aivideo/api'
import { bad } from '../../../../aivideo/common'
import { retryItem } from '../../../../aivideo/task-service'

/** 重试失败的候选 / 分片（POST /api/ai-video/tasks/items/retry，{ taskId, itemId, requestId }）：requestId 幂等 */
export default defineEventHandler(async event => {
  const user = await requireUser(event, AIVIDEO_PERM)
  await rateLimit(event, 'aivideo-retry', 60, 60)
  let body: unknown
  try { body = await readBody(event) } catch { return bad('请求体不是合法的 JSON') }
  return retryItem(user.id, body)
})
