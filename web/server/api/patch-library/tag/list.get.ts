import { PATCH_VIEW_PERM } from '../../../aivideo/api'
import { listTags } from '../../../aivideo/preroll-library'

/** 标签列表（GET /api/patch-library/tag/list） */
export default defineEventHandler(async event => {
  await requireUser(event, PATCH_VIEW_PERM)
  return listTags()
})
