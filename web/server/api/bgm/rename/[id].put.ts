import { bgmRenameSchema, renameBgm } from '../../../lightedit/bgm-service'
import { parseBody, requireLightedit } from '../../../lightedit/http'

/** 重命名 BGM（PUT /api/bgm/rename/:id，{ newName, category? }）：仅本人 */
export default defineEventHandler(async event => {
  const user = await requireLightedit(event)
  return renameBgm(user, intParam(event, 'id'), await parseBody(event, bgmRenameSchema))
})
