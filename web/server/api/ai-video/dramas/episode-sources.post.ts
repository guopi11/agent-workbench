import { AIVIDEO_PERM } from '../../../aivideo/api'
import { episodeSources } from '../../../aivideo/drama-search'

/** 剧目正片来源（POST /api/ai-video/dramas/episode-sources?includeAllSources=，body 为剧目 Code 数组，最多 5 个） */
export default defineEventHandler(async event => {
  await requireUser(event, AIVIDEO_PERM)
  let body: unknown
  try { body = await readBody(event) } catch { throw createError({ statusCode: 400, statusMessage: '请求体不是合法的 JSON' }) }
  return episodeSources(body, getQuery(event).includeAllSources === 'true')
})
