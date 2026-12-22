import { PATCH_EDIT_PERM } from '../../../aivideo/api'
import { deleteAiVideo } from '../../../aivideo/preroll-library'

/** 删除单条 AI 视频（DELETE /api/patch-library/ai-video/:videoId）：软删，仅上传人或管理员 */
export default defineEventHandler(async event => {
  const user = await requireUser(event, PATCH_EDIT_PERM)
  return deleteAiVideo(user, intParam(event, 'videoId'))
})
