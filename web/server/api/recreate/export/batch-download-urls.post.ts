import { batchDownloadSchema, batchDownloadUrls } from '../../../lightedit/export-service'
import { parseBody, requireLightedit } from '../../../lightedit/http'

/** 批量下载链接（POST /api/recreate/export/batch-download-urls）：只返回待确认任务的成片，不可见的静默跳过 */
export default defineEventHandler(async event => {
  const user = await requireLightedit(event)
  const body = await parseBody(event, batchDownloadSchema)
  return batchDownloadUrls(user, body.ids)
})
