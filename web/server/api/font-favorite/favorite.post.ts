import { favoriteFont, fontFavoriteSchema } from '../../lightedit/font-service'
import { parseBody, requireLightedit } from '../../lightedit/http'

/** 收藏字体（POST /api/font-favorite/favorite，{ fontFile }）：幂等 */
export default defineEventHandler(async event => {
  const user = await requireLightedit(event)
  const body = await parseBody(event, fontFavoriteSchema)
  return favoriteFont(user, body.fontFile, true)
})
