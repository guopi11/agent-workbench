import { exportPageSchema, pageExports } from '../../../lightedit/export-service'
import { parseBody, requireLightedit } from '../../../lightedit/http'

/** 导出任务分页（POST /api/recreate/export/page）：本人 + 同设计组可见，默认近 7 天 */
export default defineEventHandler(async event => {
  const user = await requireLightedit(event)
  const q = await parseBody(event, exportPageSchema)
  return pageExports(user, q)
})
