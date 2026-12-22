/**
 * AI 视频每日额度（原 manager AiVideoVideoQuotaServiceImpl）：Seedance、火山解说、腾讯解说各自计数，共用一个每日上限。
 *
 * 配置（进程环境变量）：AIVIDEO_QUOTA_ENABLED（默认 true）、AIVIDEO_QUOTA_DAILY（默认 20）、AIVIDEO_QUOTA_WHITELIST（逗号分隔 userId）。
 * Redis：
 * - 计数 agent:aivideo:quota:{userId}:{yyyyMMdd(UTC+8)}:{route}（TTL 3 天）
 * - 请求索引 agent:aivideo:quota-req:{userId}:{route}:{requestId} = STATE|fingerprint|date|reservedAt（TTL 90 天）
 *   STATE：RESERVED / CONFIRMED / REFUNDED / UNCERTAIN
 *
 * 与原版的差异：原版只在「查询详情 / 取消」时发现失败才退额度（任务失败后用户不查就不退）；
 * 这里由 worker 在任务进入 FAILED / TIMEOUT / SUBMIT_UNKNOWN 时立即退回，查询路径仍保留兜底。
 */
import { AI_VIDEO_MESSAGES, QUOTA_DEFAULTS, type QuotaItem, type QuotaResp, type QuotaRoute } from '#shared/aivideo'
import { bad, cnDate } from './common'

const DAY_TTL = 3 * 24 * 3600
const REQ_TTL = 90 * 24 * 3600

export function quotaConfig() {
  const enabled = (process.env.AIVIDEO_QUOTA_ENABLED ?? String(QUOTA_DEFAULTS.enabled)) !== 'false'
  const n = Number(process.env.AIVIDEO_QUOTA_DAILY ?? QUOTA_DEFAULTS.daily)
  const daily = Number.isInteger(n) && n >= 0 ? n : QUOTA_DEFAULTS.daily
  const whitelist = new Set((process.env.AIVIDEO_QUOTA_WHITELIST ?? '').split(',').map(s => s.trim()).filter(Boolean).map(Number))
  return { enabled, daily, whitelist }
}

const usedKey = (userId: number, date: string, route: QuotaRoute) => `agent:aivideo:quota:${userId}:${date}:${route}`
const reqKey = (userId: number, route: QuotaRoute, requestId: string) => `agent:aivideo:quota-req:${userId}:${route}:${requestId}`

function unlimitedFor(userId: number) {
  const c = quotaConfig()
  return { ...c, unlimited: !c.enabled || c.whitelist.has(userId) }
}

export async function getQuota(userId: number): Promise<QuotaResp> {
  const c = unlimitedFor(userId)
  const date = cnDate()
  const redis = useRedis()
  const routes: QuotaRoute[] = ['SEEDANCE', 'VOLCANO_NARRATION', 'TENCENT_NARRATION']
  const values = await redis.mget(...routes.map(r => usedKey(userId, date, r)))
  const item = (i: number): QuotaItem => {
    const used = Number(values[i] ?? 0) || 0
    return c.unlimited ? { limit: c.daily, used, remaining: null, unlimited: true } : { limit: c.daily, used, remaining: Math.max(0, c.daily - used), unlimited: false }
  }
  return { quotaDate: date, enabled: c.enabled, whitelisted: c.whitelist.has(userId), seedance: item(0), volcanoNarration: item(1), tencentNarration: item(2) }
}

// 返回码：1 已预占；2 额度用完；3 同请求处理中；4 已确认（放行）；5 不确定（放行）；6 参数不一致；7 已退款
const RESERVE_LUA = `
local idx = redis.call('GET', KEYS[2])
local now = tonumber(ARGV[3])
if idx then
  local state, fp, date, at = string.match(idx, '([^|]*)|([^|]*)|([^|]*)|([^|]*)')
  if fp ~= ARGV[1] then return {6, 0} end
  if state == 'RESERVED' then
    if now - tonumber(at) > tonumber(ARGV[4]) then return {5, 0} end
    return {3, 0}
  end
  if state == 'CONFIRMED' then return {4, 0} end
  if state == 'REFUNDED' then return {7, 0} end
  return {5, 0}
end
local used = tonumber(redis.call('GET', KEYS[1]) or '0')
local limit = tonumber(ARGV[2])
if used >= limit then return {2, used} end
redis.call('INCR', KEYS[1])
redis.call('EXPIRE', KEYS[1], ${DAY_TTL})
redis.call('SET', KEYS[2], 'RESERVED|' .. ARGV[1] .. '|' .. ARGV[5] .. '|' .. ARGV[3], 'EX', ${REQ_TTL})
return {1, used + 1}
`

const SET_STATE_LUA = `
local idx = redis.call('GET', KEYS[1])
if not idx then return 0 end
local state, fp, date, at = string.match(idx, '([^|]*)|([^|]*)|([^|]*)|([^|]*)')
if state == 'REFUNDED' then return 2 end
if ARGV[1] == 'REFUNDED' then
  local k = ARGV[2] .. date .. ':' .. ARGV[3]
  local used = tonumber(redis.call('GET', k) or '0')
  if used > 0 then redis.call('DECR', k) end
end
redis.call('SET', KEYS[1], ARGV[1] .. '|' .. fp .. '|' .. date .. '|' .. at, 'EX', ${REQ_TTL})
return 1
`

export interface QuotaReservation { reserved: boolean; route: QuotaRoute }

/** 创建前预占额度；不计额度（未开启 / 白名单）时 reserved=false */
export async function reserveQuota(userId: number, route: QuotaRoute, requestId: string, fingerprint: string): Promise<QuotaReservation> {
  const c = unlimitedFor(userId)
  if (c.unlimited) return { reserved: false, route }
  const date = cnDate()
  const [code, used] = (await useRedis().eval(RESERVE_LUA, 2, usedKey(userId, date, route), reqKey(userId, route, requestId),
    fingerprint, String(c.daily), String(Date.now()), String(QUOTA_DEFAULTS.reservedStaleMinutes * 60_000), date)) as [number, number]
  if (code === 1) return { reserved: true, route }
  if (code === 4 || code === 5) return { reserved: false, route }
  if (code === 2) bad(AI_VIDEO_MESSAGES.quotaExceeded(used, c.daily), 429)
  if (code === 3) bad(AI_VIDEO_MESSAGES.quotaInFlight, 409)
  if (code === 6) bad(AI_VIDEO_MESSAGES.quotaRequestConflict, 409)
  bad(AI_VIDEO_MESSAGES.quotaRequestRefunded, 409)
}

export async function confirmQuota(userId: number, route: QuotaRoute, requestId: string) {
  await useRedis().eval(SET_STATE_LUA, 1, reqKey(userId, route, requestId), 'CONFIRMED', `agent:aivideo:quota:${userId}:`, route).catch(() => {})
}

/**
 * 退回额度（幂等）：REFUNDED = 已退或本来就没有预占；REFUND_PENDING = Redis 失败，稍后重试。
 */
export async function refundQuota(userId: number, route: QuotaRoute, requestId: string): Promise<'REFUNDED' | 'REFUND_PENDING'> {
  try {
    await useRedis().eval(SET_STATE_LUA, 1, reqKey(userId, route, requestId), 'REFUNDED', `agent:aivideo:quota:${userId}:`, route)
    return 'REFUNDED'
  } catch (e) {
    console.warn('[aivideo] 额度退回失败，稍后重试', userId, route, requestId, (e as Error).message)
    return 'REFUND_PENDING'
  }
}
