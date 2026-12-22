import { fontSaveSchema, saveFontTemplate } from '../../lightedit/font-service'
import { parseBody, requireLightedit } from '../../lightedit/http'

/** 保存字体模板（POST /api/font-template/save）：同名、同样式报错；带 id 时更新本人模板 */
export default defineEventHandler(async event => {
  const user = await requireLightedit(event)
  await rateLimit(event, 'lightedit-font-save', 60, 60)
  return saveFontTemplate(user, await parseBody(event, fontSaveSchema))
})
