import { PATCH_EDIT_PERM } from '../../../aivideo/api'
import { deleteTag } from '../../../aivideo/preroll-library'

/** 删除标签（DELETE /api/patch-library/tag/:id）：本人创建的或管理员；连带解除与贴片的关联 */
export default defineEventHandler(async event => {
  const user = await requireUser(event, PATCH_EDIT_PERM)
  return deleteTag(user, intParam(event, 'id'))
})
