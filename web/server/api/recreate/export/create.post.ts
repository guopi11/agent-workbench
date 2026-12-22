import { createExport } from '../../../lightedit/export-service'
import { requireLightedit } from '../../../lightedit/http'

/** 提交二创导出（POST /api/recreate/export/create）：校验后建任务，渲染由后台 worker 完成；同一 clientRequestId 返回同一任务 */
export default defineEventHandler(async event => {
  const user = await requireLightedit(event)
  await rateLimit(event, 'lightedit-export-create', 30, 60)
  let raw: unknown
  try { raw = await readBody(event) } catch { throw createError({ statusCode: 400, statusMessage: '请求体不是合法的 JSON' }) }
  return createExport(user, raw)
})
