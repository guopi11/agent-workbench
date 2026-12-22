import { AIVIDEO_PERM } from '../../../aivideo/api'
import { deletePortrait } from '../../../aivideo/portraits'

/** 删除虚拟人像（DELETE /api/ai-video/virtual-portraits/:id）：只有 ACTIVE / FAILED / DELETE_FAILED 可删，被进行中的任务引用时拒绝 */
export default defineEventHandler(async event => {
  const user = await requireUser(event, AIVIDEO_PERM)
  return deletePortrait(user.id, getRouterParam(event, 'id'))
})
