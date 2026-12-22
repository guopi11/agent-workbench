import { deleteFontTemplate } from '../../lightedit/font-service'
import { requireLightedit } from '../../lightedit/http'

/** 删除字体模板（DELETE /api/font-template/:id）：软删，系统模板与他人模板不可删 */
export default defineEventHandler(async event => {
  const user = await requireLightedit(event)
  return deleteFontTemplate(user, intParam(event, 'id'))
})
