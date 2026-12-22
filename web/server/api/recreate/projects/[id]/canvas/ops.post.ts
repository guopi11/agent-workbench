import { z } from 'zod'
import { applyCanvasOp, canvasOpSchema } from '../../../../../recreate/canvas-ops'

const schema = z.object({ op: canvasOpSchema, baseVersion: z.number().int().optional() })

/** 用户在页面上的画布编辑（新建、改文案、移动、删除…），与创作助手走同一套操作 */
export default defineEventHandler(async event => {
  const user = await requireUser(event)
  const projectId = intParam(event, 'id')
  const { op, baseVersion } = await readValidatedBody(event, b => schema.parse(b))
  const r = await applyCanvasOp({ projectId, userId: user.id, op, source: 'user', baseVersion })
  return { fromVersion: r.fromVersion, toVersion: r.toVersion, nodeIds: r.nodeIds, canvas: r.canvas }
})
