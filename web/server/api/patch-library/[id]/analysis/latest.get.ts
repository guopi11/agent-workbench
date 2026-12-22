import { PATCH_VIEW_PERM } from '../../../../aivideo/api'
import { latestPrerollAnalysis } from '../../../../aivideo/preroll-library'

/** 最近一次前贴分析（GET /api/patch-library/:id/analysis/latest）：analyzable 表示这条前贴能否分析（需要已知时长） */
export default defineEventHandler(async event => {
  await requireUser(event, PATCH_VIEW_PERM)
  return latestPrerollAnalysis(intParam(event, 'id'))
})
