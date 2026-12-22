import { deleteBgm } from '../../../lightedit/bgm-service'
import { requireLightedit } from '../../../lightedit/http'

/** 删除 BGM（DELETE /api/bgm/delete/:id）：软删，仅本人 */
export default defineEventHandler(async event => {
  const user = await requireLightedit(event)
  return deleteBgm(user, intParam(event, 'id'))
})
