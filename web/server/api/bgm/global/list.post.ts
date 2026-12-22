import { bgmListSchema, listGlobalBgm } from '../../../lightedit/bgm-service'
import { parseBody, requireLightedit } from '../../../lightedit/http'

/** 全局 BGM 列表（POST /api/bgm/global/list）：所有人上传的 + 系统 BGM，可按上传人过滤 */
export default defineEventHandler(async event => {
  const user = await requireLightedit(event)
  return listGlobalBgm(user, await parseBody(event, bgmListSchema))
})
