import { PATCH_VIEW_PERM } from '../../../../aivideo/api'
import { getPrerollAnalysisTask } from '../../../../aivideo/preroll-library'

/** 前贴分析任务状态（GET /api/patch-library/analysis/task/:taskId）：轮询用，完成后带 result */
export default defineEventHandler(async event => {
  await requireUser(event, PATCH_VIEW_PERM)
  return getPrerollAnalysisTask(intParam(event, 'taskId'))
})
