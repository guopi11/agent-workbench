import { AIVIDEO_PERM } from '../../../aivideo/api'
import { dramaSearchSchema, searchDramas } from '../../../aivideo/drama-search'
import { bad } from '../../../aivideo/common'

/** 剧目搜索（GET /api/ai-video/dramas/search?q=&quick=）：quick=true 只返回 { dramaId, title } */
export default defineEventHandler(async event => {
  await requireUser(event, AIVIDEO_PERM)
  const r = dramaSearchSchema.safeParse(getQuery(event))
  if (!r.success) return bad(r.error.issues[0]?.message ?? '参数不合法')
  return searchDramas(r.data.q, r.data.quick === 'true')
})
