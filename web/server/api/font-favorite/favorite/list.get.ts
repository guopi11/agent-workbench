import { requireLightedit } from '../../../lightedit/http'
import { listFontFavorites } from '../../../lightedit/font-service'

/** 字体收藏列表（GET /api/font-favorite/favorite/list）：收藏时间倒序 */
export default defineEventHandler(async event => {
  const user = await requireLightedit(event)
  return listFontFavorites(user)
})
