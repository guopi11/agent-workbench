import { parseBody, requireLightedit } from '../../../lightedit/http'
import { createSeparation, separationCreateSchema } from '../../../lightedit/separation-service'

/** 创建人声分离任务（POST /api/separation/task/create）：taskId 由输入与起止时间哈希得出，同样的请求返回同一任务 */
export default defineEventHandler(async event => {
  const user = await requireLightedit(event)
  await rateLimit(event, 'lightedit-separation-create', 30, 60)
  return createSeparation(user, await parseBody(event, separationCreateSchema))
})
