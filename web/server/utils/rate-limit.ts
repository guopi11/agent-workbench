import type { H3Event } from 'h3'

/**
 * 固定窗口限流（Redis INCR + EXPIRE），对应原项目各 Controller 的 @RateLimiter。
 * 按用户限流；未登录接口按 IP。
 */
export async function rateLimit(event: H3Event, bucket: string, limit: number, windowSeconds: number) {
  const user = event.context.user
  // 免登录时所有访客都是同一个默认用户，按用户限流会让大家共用一个限额，所以改按 IP
  const id = user && !event.context.autoLogin ? `u${user.id}` : getRequestIP(event, { xForwardedFor: true }) || 'unknown'
  const key = rk.rate(bucket, id)
  const redis = useRedis()
  const count = await redis.incr(key)
  if (count === 1) await redis.expire(key, windowSeconds)
  if (count > limit) {
    throw createError({ statusCode: 429, statusMessage: '操作过于频繁，请稍后再试' })
  }
}
