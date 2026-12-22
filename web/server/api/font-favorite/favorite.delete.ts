import { favoriteFont, fontFavoriteSchema } from '../../lightedit/font-service'
import { parseBody, requireLightedit } from '../../lightedit/http'

/** 取消收藏字体（DELETE /api/font-favorite/favorite，body { fontFile }）：幂等 */
export default defineEventHandler(async event => {
  const user = await requireLightedit(event)
  const body = await parseBody(event, fontFavoriteSchema)
  return favoriteFont(user, body.fontFile, false)
})
