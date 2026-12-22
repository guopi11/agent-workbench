import { PATCH_VIEW_PERM } from '../../../aivideo/api'
import { listAiVideoGroups } from '../../../aivideo/preroll-library'

/** 贴片的 AI 视频组（GET /api/patch-library/ai-video/groups?prerollId=） */
export default defineEventHandler(async event => {
  await requireUser(event, PATCH_VIEW_PERM)
  return listAiVideoGroups(intParam(event, 'prerollId', 'query'))
})
