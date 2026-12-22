/**
 * AI 视频 / 前贴库接口的公共封装：权限码、创建 / 查询详情的处理器工厂。
 * 六项能力的创建与查询接口形态完全一致，只是能力类型不同，用工厂生成，避免十几份重复代码。
 */
import type { CapabilityType } from '#shared/aivideo'
import { createAiVideoTask, getTaskDetail } from './task-service'
import type { ExtCapabilityType } from './types'

export const AIVIDEO_PERM = 'putin:aivideo:use'
export const PATCH_VIEW_PERM = 'content:patchLibrary:view'
export const PATCH_EDIT_PERM = 'content:patchLibrary:edit'

/** 创建任务：只落库返回 { taskId, status: 'QUEUED' }，生成由 worker 推进；限流 30 次 / 分钟 */
export function createTaskHandler(capability: ExtCapabilityType) {
  return defineEventHandler(async event => {
    const user = await requireUser(event, AIVIDEO_PERM)
    await rateLimit(event, `aivideo-create-${capability}`, 30, 60)
    let body: unknown
    try { body = await readBody(event) } catch { throw createError({ statusCode: 400, statusMessage: '请求体不是合法的 JSON' }) }
    return createAiVideoTask(user.id, capability, body)
  })
}

/** 查询任务详情（owner 隔离；taskId 在 query 里；失败任务查询时兜底退额度） */
export function taskDetailHandler(capability: CapabilityType) {
  return defineEventHandler(async event => {
    const user = await requireUser(event, AIVIDEO_PERM)
    return getTaskDetail(user.id, getQuery(event).taskId, capability)
  })
}
