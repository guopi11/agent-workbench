import { getFontTemplate } from '../../lightedit/font-service'
import { requireLightedit } from '../../lightedit/http'

/** 字体模板详情（GET /api/font-template/:id）：本人或系统模板 */
export default defineEventHandler(async event => {
  const user = await requireLightedit(event)
  return getFontTemplate(user, intParam(event, 'id'))
})
