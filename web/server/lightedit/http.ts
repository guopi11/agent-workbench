/**
 * 轻加工接口层的公共小工具：权限、请求体 / 查询参数校验、错误构造。
 * Nitro 自动导入（requireUser / readBody 等）在这里直接可用。
 */
import type { H3Event } from 'h3'
import type { ZodType } from 'zod'
import type { SessionUser } from '../utils/auth'
import { zodMessage } from './export-schema'

/** 轻加工（导出、BGM、字体、字幕、人声分离、来源素材）统一权限码 */
export const LIGHTEDIT_PERM = 'putin:recreate:lightedit'

export function requireLightedit(event: H3Event): Promise<SessionUser> {
  return requireUser(event, LIGHTEDIT_PERM)
}

/** 业务错误：HTTP 状态 + 中文提示（前端 errorText() 展示 statusMessage） */
export function fail(statusCode: number, statusMessage: string): never {
  throw createError({ statusCode, statusMessage })
}

export function parseWith<T>(schema: ZodType<T>, raw: unknown): T {
  const r = schema.safeParse(raw)
  if (!r.success) return fail(400, zodMessage(r.error))
  return r.data
}

export async function parseBody<T>(event: H3Event, schema: ZodType<T>): Promise<T> {
  let raw: unknown
  try { raw = await readBody(event) } catch { return fail(400, '请求体不是合法的 JSON') }
  return parseWith(schema, raw ?? {})
}

export function parseQuery<T>(event: H3Event, schema: ZodType<T>): T {
  return parseWith(schema, getQuery(event))
}

/** 可见范围：返回 null 表示不限制（管理员）；否则是可见创建人 ID（本人 + 同设计组） */
export async function visibleCreatorIds(user: SessionUser): Promise<number[] | null> {
  if (user.role === 'admin' || user.permissions.includes('*')) return null
  if (!user.groupId) return [user.id]
  const rows = await prisma.user.findMany({ where: { groupId: user.groupId }, select: { id: true } })
  const ids = new Set(rows.map(r => r.id))
  ids.add(user.id)
  return [...ids]
}
