import { AIVIDEO_PERM } from '../../../aivideo/api'
import { getPortrait } from '../../../aivideo/portraits'

/** 虚拟人像详情（GET /api/ai-video/virtual-portraits/:id） */
export default defineEventHandler(async event => {
  const user = await requireUser(event, AIVIDEO_PERM)
  return getPortrait(user.id, getRouterParam(event, 'id'))
})
