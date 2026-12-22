import { PATCH_EDIT_PERM } from '../../aivideo/api'
import { editPreroll, prerollEditSchema } from '../../aivideo/preroll-library'
import { bad } from '../../aivideo/common'

/** 编辑前贴（PUT /api/patch-library/edit）：只改传入的字段；仅本人或管理员 */
export default defineEventHandler(async event => {
  const user = await requireUser(event, PATCH_EDIT_PERM)
  await rateLimit(event, 'patch-library-write', 60, 60)
  let body: unknown
  try { body = await readBody(event) } catch { return bad('请求体不是合法的 JSON') }
  const r = prerollEditSchema.safeParse(body ?? {})
  if (!r.success) return bad(r.error.issues[0]?.message ?? '参数不合法')
  return editPreroll(user, r.data)
})
