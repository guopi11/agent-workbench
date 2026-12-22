import type { H3Event } from 'h3'

/**
 * 固定窗口限流（Redis INCR + EXPIRE），对应原项目各 Controller 的 @RateLimiter。
 * 按用户限流；未登录接口按 IP。
 */
export async function rateLimit(event: H3Event, bucket: string, limit: number, windowSeconds: number) {
  const user = event.context.user
  const id = user ? `u${user.id}` : getRequestIP(event, { xForwardedFor: true }) || 'unknown'
  const key = rk.rate(bucket, id)
  const redis = useRedis()
  const count = await redis.incr(key)
  if (count === 1) await redis.expire(key, windowSeconds)
  if (count > limit) {
    throw createError({ statusCode: 429, statusMessage: '操作过于频繁，请稍后再试' })
  }
}
