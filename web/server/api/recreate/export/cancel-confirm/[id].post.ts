import { cancelConfirm } from '../../../../lightedit/export-service'
import { requireLightedit } from '../../../../lightedit/http'

/** 取消入库（POST /api/recreate/export/cancel-confirm/:id）：仅入库人本人，软删素材，任务回到待确认 */
export default defineEventHandler(async event => {
  const user = await requireLightedit(event)
  await rateLimit(event, 'lightedit-export-confirm', 30, 60)
  return cancelConfirm(user, intParam(event, 'id'))
})
