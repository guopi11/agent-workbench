import { fontPageSchema, pageFontTemplates } from '../../lightedit/font-service'
import { parseBody, requireLightedit } from '../../lightedit/http'

/** 字体模板分页（POST /api/font-template/page）：本人 + 系统模板，系统在前 */
export default defineEventHandler(async event => {
  const user = await requireLightedit(event)
  return pageFontTemplates(user, await parseBody(event, fontPageSchema))
})
