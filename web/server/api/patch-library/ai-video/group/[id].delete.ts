import { PATCH_EDIT_PERM } from '../../../../aivideo/api'
import { deleteAiVideoGroup } from '../../../../aivideo/preroll-library'

/** 删除整组 AI 视频（DELETE /api/patch-library/ai-video/group/:id）：软删，仅上传人或管理员 */
export default defineEventHandler(async event => {
  const user = await requireUser(event, PATCH_EDIT_PERM)
  return deleteAiVideoGroup(user, intParam(event, 'id'))
})
