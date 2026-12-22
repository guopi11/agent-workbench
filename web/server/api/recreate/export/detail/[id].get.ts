import { getExportDetail } from '../../../../lightedit/export-service'
import { requireLightedit } from '../../../../lightedit/http'

/** 导出任务详情（GET /api/recreate/export/detail/:id）：含默认素材名与完整提交请求 */
export default defineEventHandler(async event => {
  const user = await requireLightedit(event)
  return getExportDetail(user, intParam(event, 'id'))
})
