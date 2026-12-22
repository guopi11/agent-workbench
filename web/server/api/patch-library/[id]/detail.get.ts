import { PATCH_VIEW_PERM } from '../../../aivideo/api'
import { getPrerollDetail } from '../../../aivideo/preroll-library'

/** 前贴详情（GET /api/patch-library/:id/detail）：含 AI 视频组与 canEditPreroll / canEditAiVideo */
export default defineEventHandler(async event => {
  const user = await requireUser(event, PATCH_VIEW_PERM)
  return getPrerollDetail(user, intParam(event, 'id'))
})
