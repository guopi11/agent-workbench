import { PATCH_VIEW_PERM } from '../../aivideo/api'
import { bad } from '../../aivideo/common'
import { listByProductLine } from '../../aivideo/preroll-library'

/** 某产品线可用的前贴（GET /api/patch-library/list-by-product-line?productLine=）：该产品线专属 + 通用，最多 200 条 */
export default defineEventHandler(async event => {
  await requireUser(event, PATCH_VIEW_PERM)
  const productLine = String(getQuery(event).productLine ?? '').trim()
  if (!/^[a-z]{2,32}$/.test(productLine)) return bad('productLine 不合法')
  return listByProductLine(productLine)
})
