import dayjs from 'dayjs'
import type { SessionUser } from '../../utils/auth'

/**
 * 用户画像（原 AiUserProfileService）：区分投放者与观察者，投放者附带近 7 天个人与同组基准。
 * Redis 缓存 12 小时。
 */
export type UserProfile =
  | { kind: 'optimizer'; nickname: string; optimizerCode: string; groupName: string | null; spend7d: number; roi7d: number | null; groupAvgSpend7d: number; groupRoi7d: number | null }
  | { kind: 'observer'; nickname: string }

const LOOKBACK_DAYS = 7
const CACHE_SECONDS = 12 * 3600

export async function loadUserProfile(user: SessionUser): Promise<UserProfile> {
  if (user.role !== 'optimizer' || !user.optimizerCode) return { kind: 'observer', nickname: user.nickname }
  const redis = useRedis()
  const cached = await redis.get(rk.copilotProfile(user.id))
  if (cached) return JSON.parse(cached) as UserProfile

  const from = dayjs().subtract(LOOKBACK_DAYS, 'day').format('YYYY-MM-DD')
  const to = dayjs().subtract(1, 'day').format('YYYY-MM-DD')
  const [mine] = await prisma.$queryRawUnsafe<{ spend: number | null; revenue: number | null }[]>(
    `SELECT SUM(spend)::float8 AS spend, SUM(revenue)::float8 AS revenue FROM "AdDailyReport"
      WHERE "optimizerId" = $1 AND "statDate" BETWEEN $2::date AND $3::date`, user.id, from, to)
  const [group] = user.groupId
    ? await prisma.$queryRawUnsafe<{ spend: number | null; revenue: number | null; members: number }[]>(
        `SELECT SUM(r.spend)::float8 AS spend, SUM(r.revenue)::float8 AS revenue, COUNT(DISTINCT r."optimizerId")::int AS members
           FROM "AdDailyReport" r JOIN "User" u ON u.id = r."optimizerId"
          WHERE u."groupId" = $1 AND r."statDate" BETWEEN $2::date AND $3::date`, user.groupId, from, to)
    : [{ spend: 0, revenue: 0, members: 1 }]
  const groupRow = user.groupId ? await prisma.optimizerGroup.findUnique({ where: { id: user.groupId } }) : null

  const spend = mine?.spend ?? 0
  const profile: UserProfile = {
    kind: 'optimizer',
    nickname: user.nickname,
    optimizerCode: user.optimizerCode,
    groupName: groupRow?.name ?? null,
    spend7d: spend,
    roi7d: spend > 0 ? (mine?.revenue ?? 0) / spend : null,
    groupAvgSpend7d: (group?.spend ?? 0) / Math.max(1, group?.members ?? 1),
    groupRoi7d: group?.spend ? (group.revenue ?? 0) / group.spend : null
  }
  await redis.set(rk.copilotProfile(user.id), JSON.stringify(profile), 'EX', CACHE_SECONDS)
  return profile
}
