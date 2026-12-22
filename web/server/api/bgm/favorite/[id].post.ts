import { favoriteBgm } from '../../../lightedit/bgm-service'
import { requireLightedit } from '../../../lightedit/http'

/** 收藏 BGM（POST /api/bgm/favorite/:id）：幂等，可收藏他人记录 */
export default defineEventHandler(async event => {
  const user = await requireLightedit(event)
  return favoriteBgm(user, intParam(event, 'id'), true)
})
