import type { H3Event } from 'h3'

/** 读取正整数 ID（路径参数或查询参数）；不合法时返回 400，避免把 NaN 传给 Prisma 变成 500 */
export function intParam(event: H3Event, name: string, from: 'route' | 'query' = 'route'): number {
  const raw = from === 'route' ? getRouterParam(event, name) : getQuery(event)[name]
  const n = Number(raw)
  if (!Number.isSafeInteger(n) || n <= 0) throw createError({ statusCode: 400, statusMessage: `参数 ${name} 不合法` })
  return n
}
