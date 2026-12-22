import { bgmDetail } from '../../../lightedit/bgm-service'
import { requireLightedit } from '../../../lightedit/http'

/** BGM 详情（GET /api/bgm/detail/:id）：非管理员只能看自己的和系统的 */
export default defineEventHandler(async event => {
  const user = await requireLightedit(event)
  return bgmDetail(user, intParam(event, 'id'))
})
