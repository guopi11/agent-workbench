import { bgmListSchema, listPersonalBgm } from '../../lightedit/bgm-service'
import { parseBody, requireLightedit } from '../../lightedit/http'

/** 个人 BGM 列表（POST /api/bgm/list）：本人记录，收藏置顶 */
export default defineEventHandler(async event => {
  const user = await requireLightedit(event)
  return listPersonalBgm(user, await parseBody(event, bgmListSchema))
})
