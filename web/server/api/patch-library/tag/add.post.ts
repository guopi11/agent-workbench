import { PATCH_EDIT_PERM } from '../../../aivideo/api'
import { bad } from '../../../aivideo/common'
import { addTag, tagAddSchema } from '../../../aivideo/preroll-library'

/** 新增标签（POST /api/patch-library/tag/add，{ tagName }）：名称 ≤ 7 字，已存在则直接返回已有标签 */
export default defineEventHandler(async event => {
  const user = await requireUser(event, PATCH_EDIT_PERM)
  await rateLimit(event, 'patch-library-write', 60, 60)
  let body: unknown
  try { body = await readBody(event) } catch { return bad('请求体不是合法的 JSON') }
  const r = tagAddSchema.safeParse(body ?? {})
  if (!r.success) return bad(r.error.issues[0]?.message ?? '参数不合法')
  return addTag(user, r.data.tagName)
})
