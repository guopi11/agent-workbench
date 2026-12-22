import { getSubtitleTask } from '../../../lightedit/subtitle-service'
import { requireLightedit } from '../../../lightedit/http'

/** 查询字幕识别结果（GET /api/subtitle/task/get?taskNo=）：只能查本人任务 */
export default defineEventHandler(async event => {
  const user = await requireLightedit(event)
  const taskNo = String(getQuery(event).taskNo ?? '').trim()
  if (!/^SR\d{14}[0-9a-f]{8}$/.test(taskNo)) throw createError({ statusCode: 400, statusMessage: '参数 taskNo 不合法' })
  return getSubtitleTask(user, taskNo)
})
