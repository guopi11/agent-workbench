import { PATCH_EDIT_PERM } from '../../../aivideo/api'
import { bad } from '../../../aivideo/common'
import { groupUpdateSchema, updateAiVideoGroup } from '../../../aivideo/preroll-library'

/** 修改 AI 视频组的组名 / 提示词（PUT /api/patch-library/ai-video/group）：仅上传人或管理员 */
export default defineEventHandler(async event => {
  const user = await requireUser(event, PATCH_EDIT_PERM)
  await rateLimit(event, 'patch-library-write', 60, 60)
  let body: unknown
  try { body = await readBody(event) } catch { return bad('请求体不是合法的 JSON') }
  const r = groupUpdateSchema.safeParse(body ?? {})
  if (!r.success) return bad(r.error.issues[0]?.message ?? '参数不合法')
  return updateAiVideoGroup(user, r.data)
})
