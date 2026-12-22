import { PATCH_VIEW_PERM } from '../../../aivideo/api'
import { bad } from '../../../aivideo/common'
import { analysisSchema, createPrerollAnalysis } from '../../../aivideo/preroll-library'

/**
 * 提交前贴分析（POST /api/patch-library/:id/analysis，{ outputMode?, startMs?, endMs?, force? }）：
 * 本地 Qwen 分析前贴结构并生成 Seedance 分段提示词；同一前贴同样的区间与模式直接复用已有任务（reused=true），force=true 重新分析。
 */
export default defineEventHandler(async event => {
  const user = await requireUser(event, PATCH_VIEW_PERM)
  await rateLimit(event, 'patch-library-analysis', 20, 60)
  let body: unknown
  try { body = (await readBody(event)) ?? {} } catch { return bad('请求体不是合法的 JSON') }
  const r = analysisSchema.safeParse(body)
  if (!r.success) return bad(r.error.issues[0]?.message ?? '参数不合法')
  return createPrerollAnalysis(user, intParam(event, 'id'), r.data)
})
