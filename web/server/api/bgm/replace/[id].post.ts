import { replaceBgm } from '../../../lightedit/bgm-service'
import { requireLightedit } from '../../../lightedit/http'

/** 替换 BGM 文件（POST /api/bgm/replace/:id，multipart：file + version + replaceReason?）：仅本人，version 不一致返回 409 */
export default defineEventHandler(async event => {
  const user = await requireLightedit(event)
  await rateLimit(event, 'lightedit-bgm-upload', 20, 60)
  return replaceBgm(event, user, intParam(event, 'id'))
})
