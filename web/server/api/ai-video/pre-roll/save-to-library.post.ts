import { AIVIDEO_PERM, PATCH_EDIT_PERM } from '../../../aivideo/api'
import { bad } from '../../../aivideo/common'
import { saveTaskToLibrary, saveToLibrarySchema } from '../../../aivideo/preroll-library'

/** 把成功的前贴视频保存到前贴库（POST /api/ai-video/pre-roll/save-to-library）：需要 AI 视频与前贴库编辑两个权限；同文件覆盖更新，记 sourceTaskId 回链 */
export default defineEventHandler(async event => {
  const user = await requireUser(event, AIVIDEO_PERM)
  await requireUser(event, PATCH_EDIT_PERM)
  await rateLimit(event, 'aivideo-save-preroll', 30, 60)
  let body: unknown
  try { body = await readBody(event) } catch { return bad('请求体不是合法的 JSON') }
  const r = saveToLibrarySchema.safeParse(body ?? {})
  if (!r.success) return bad(r.error.issues[0]?.message ?? '参数不合法')
  return saveTaskToLibrary(user, r.data)
})
