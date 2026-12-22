import { PATCH_EDIT_PERM } from '../../../aivideo/api'
import { bad } from '../../../aivideo/common'
import { createAiVideoGroup, groupCreateSchema } from '../../../aivideo/preroll-library'

/** 上传一组 AI 视频（POST /api/patch-library/ai-video/group）：每次 ≤ 50 条，每个贴片 ≤ 5 组；组名留空按「上传人-MMdd HH:mm」 */
export default defineEventHandler(async event => {
  const user = await requireUser(event, PATCH_EDIT_PERM)
  await rateLimit(event, 'patch-library-write', 60, 60)
  let body: unknown
  try { body = await readBody(event) } catch { return bad('请求体不是合法的 JSON') }
  const r = groupCreateSchema.safeParse(body ?? {})
  if (!r.success) return bad(r.error.issues[0]?.message ?? '参数不合法')
  return createAiVideoGroup(user, r.data)
})
