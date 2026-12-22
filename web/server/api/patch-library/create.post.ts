import { PATCH_EDIT_PERM } from '../../aivideo/api'
import { createPreroll, prerollCreateSchema } from '../../aivideo/preroll-library'
import { bad } from '../../aivideo/common'

/** 创建前贴（POST /api/patch-library/create）：视频先用 /api/patch-library/upload 上传；同文件 + 类型 + 产品线已存在时覆盖更新 */
export default defineEventHandler(async event => {
  const user = await requireUser(event, PATCH_EDIT_PERM)
  await rateLimit(event, 'patch-library-write', 60, 60)
  let body: unknown
  try { body = await readBody(event) } catch { return bad('请求体不是合法的 JSON') }
  const r = prerollCreateSchema.safeParse(body ?? {})
  if (!r.success) return bad(r.error.issues[0]?.message ?? '参数不合法')
  const { id } = await createPreroll(user, r.data)
  return { id }
})
