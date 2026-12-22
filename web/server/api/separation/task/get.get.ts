import { getSeparation } from '../../../lightedit/separation-service'
import { requireLightedit } from '../../../lightedit/http'

/** 查询人声分离任务（GET /api/separation/task/get?taskId=）：完成后含人声 / BGM 地址与 RMS 波形 */
export default defineEventHandler(async event => {
  const user = await requireLightedit(event)
  const taskId = String(getQuery(event).taskId ?? '').trim()
  if (!/^sep_[0-9a-f]{16}$/.test(taskId)) throw createError({ statusCode: 400, statusMessage: '参数 taskId 不合法' })
  return getSeparation(user, taskId)
})
