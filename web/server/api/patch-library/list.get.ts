import { PATCH_VIEW_PERM } from '../../aivideo/api'
import { listPrerolls, parseListParams } from '../../aivideo/preroll-library'

/** 前贴库列表（GET /api/patch-library/list）：名称 / 编号 / 标签 / 时长分档 / 类型 / 上传人 / 产品线 / 剧目筛选，按更新时间倒序 */
export default defineEventHandler(async event => {
  await requireUser(event, PATCH_VIEW_PERM)
  return listPrerolls(parseListParams(getQuery(event)))
})
