import { AIVIDEO_PERM } from '../../aivideo/api'
import { listPortraits } from '../../aivideo/portraits'

/** 虚拟人像列表（GET /api/ai-video/virtual-portraits?pageNo=&pageSize=&status=&assetType=）：只列本人的 */
export default defineEventHandler(async event => {
  const user = await requireUser(event, AIVIDEO_PERM)
  return listPortraits(user.id, getQuery(event))
})
