import { requireLightedit } from '../../../lightedit/http'
import { projectVideos } from '../../../lightedit/sources'

/** 画布上已完成的视频结果（GET /api/recreate/light-edit/project-videos?projectId=） */
export default defineEventHandler(async event => {
  const user = await requireLightedit(event)
  return projectVideos(user, intParam(event, 'projectId', 'query'))
})
