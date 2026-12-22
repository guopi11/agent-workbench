import { AIVIDEO_PERM } from '../../aivideo/api'
import { listHistory } from '../../aivideo/task-service'

/** 任务历史（GET /api/ai-video/tasks）：id 倒序游标分页，默认最近 3 个月，不返回 total */
export default defineEventHandler(async event => {
  const user = await requireUser(event, AIVIDEO_PERM)
  return listHistory(user.id, getQuery(event))
})
