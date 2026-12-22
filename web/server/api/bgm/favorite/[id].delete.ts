import { favoriteBgm } from '../../../lightedit/bgm-service'
import { requireLightedit } from '../../../lightedit/http'

/** 取消收藏 BGM（DELETE /api/bgm/favorite/:id）：幂等 */
export default defineEventHandler(async event => {
  const user = await requireLightedit(event)
  return favoriteBgm(user, intParam(event, 'id'), false)
})
