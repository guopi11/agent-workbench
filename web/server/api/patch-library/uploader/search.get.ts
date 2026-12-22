import { PATCH_VIEW_PERM } from '../../../aivideo/api'
import { searchUploaders } from '../../../aivideo/preroll-library'

/** 上传人搜索（GET /api/patch-library/uploader/search?keyword=）：按昵称 / 账号模糊匹配，最多 20 个 */
export default defineEventHandler(async event => {
  await requireUser(event, PATCH_VIEW_PERM)
  return searchUploaders(String(getQuery(event).keyword ?? ''))
})
