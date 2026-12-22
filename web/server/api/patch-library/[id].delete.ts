import { PATCH_EDIT_PERM } from '../../aivideo/api'
import { deletePreroll } from '../../aivideo/preroll-library'

/** 删除前贴（DELETE /api/patch-library/:id）：软删，连带它的 AI 视频组；仅本人或管理员 */
export default defineEventHandler(async event => {
  const user = await requireUser(event, PATCH_EDIT_PERM)
  return deletePreroll(user, intParam(event, 'id'))
})
