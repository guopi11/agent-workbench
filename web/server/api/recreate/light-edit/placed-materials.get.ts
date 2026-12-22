import { parseQuery, requireLightedit } from '../../../lightedit/http'
import { placedMaterials, sourceQuerySchema } from '../../../lightedit/sources'

/** 已投放素材（GET /api/recreate/light-edit/placed-materials?projectId= 或 ?shortPlayCode=）：本剧近 7 天按消耗降序 50 条 */
export default defineEventHandler(async event => {
  const user = await requireLightedit(event)
  return placedMaterials(user, parseQuery(event, sourceQuerySchema))
})
