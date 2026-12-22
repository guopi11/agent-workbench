import { confirmExport, exportConfirmSchema } from '../../../lightedit/export-service'
import { parseBody, requireLightedit } from '../../../lightedit/http'

/** 确认入库（actionType 1）或退回重做（actionType 2）：POST /api/recreate/export/confirm */
export default defineEventHandler(async event => {
  const user = await requireLightedit(event)
  await rateLimit(event, 'lightedit-export-confirm', 30, 60)
  const body = await parseBody(event, exportConfirmSchema)
  return confirmExport(user, body)
})
