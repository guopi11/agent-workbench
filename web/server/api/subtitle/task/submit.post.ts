import { parseBody, requireLightedit } from '../../../lightedit/http'
import { submitSubtitle, subtitleSubmitSchema } from '../../../lightedit/subtitle-service'

/** 提交字幕识别（POST /api/subtitle/task/submit）：1~20 个片段，总时长 ≤ 5 分钟；命中 24 小时缓存的片段直接返回结果 */
export default defineEventHandler(async event => {
  const user = await requireLightedit(event)
  await rateLimit(event, 'lightedit-subtitle-submit', 30, 60)
  return submitSubtitle(user, await parseBody(event, subtitleSubmitSchema))
})
