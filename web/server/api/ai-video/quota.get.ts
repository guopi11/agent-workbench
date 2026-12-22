import { AIVIDEO_PERM } from '../../aivideo/api'
import { getQuota } from '../../aivideo/quota'

/** 今日视频生成额度（GET /api/ai-video/quota）：Seedance / 火山解说 / 腾讯解说各自计数、共用每日上限 */
export default defineEventHandler(async event => {
  const user = await requireUser(event, AIVIDEO_PERM)
  return getQuota(user.id)
})
