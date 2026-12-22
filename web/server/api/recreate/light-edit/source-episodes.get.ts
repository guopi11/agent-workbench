import { parseQuery, requireLightedit } from '../../../lightedit/http'
import { sourceEpisodes, sourceQuerySchema } from '../../../lightedit/sources'

/** 来源剧正片列表（GET /api/recreate/light-edit/source-episodes?projectId= 或 ?shortPlayCode=） */
export default defineEventHandler(async event => {
  const user = await requireLightedit(event)
  return sourceEpisodes(user, parseQuery(event, sourceQuerySchema))
})
