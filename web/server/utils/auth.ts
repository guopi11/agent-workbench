import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import type { H3Event } from 'h3'

/** 登录态：Redis 存会话，Cookie 只存随机令牌（HttpOnly） */
export interface SessionUser {
  id: number
  username: string
  nickname: string
  role: string
  permissions: string[]
  groupId: number | null
  optimizerCode: string | null
}

const COOKIE = 'agent_session'
const SESSION_TTL_SECONDS = 7 * 24 * 3600

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex')
  const hash = scryptSync(password, salt, 64).toString('hex')
  return `scrypt$${salt}$${hash}`
}

export function verifyPassword(password: string, stored: string): boolean {
  const [algo, salt, hash] = stored.split('$')
  if (algo !== 'scrypt' || !salt || !hash) return false
  const actual = scryptSync(password, salt, 64)
  const expected = Buffer.from(hash, 'hex')
  return expected.length === actual.length && timingSafeEqual(expected, actual)
}

export async function createSession(event: H3Event, user: SessionUser) {
  const token = randomBytes(32).toString('hex')
  await useRedis().set(rk.session(token), JSON.stringify(user), 'EX', SESSION_TTL_SECONDS)
  setCookie(event, COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: !import.meta.dev && getRequestProtocol(event) === 'https',
    path: '/',
    maxAge: SESSION_TTL_SECONDS
  })
}

export async function destroySession(event: H3Event) {
  const token = getCookie(event, COOKIE)
  if (token) await useRedis().del(rk.session(token))
  deleteCookie(event, COOKIE, { path: '/' })
}

/** 是否开启免登录（NUXT_AUTH_DISABLED=true）。运行时配置里的值可能是布尔或字符串，统一按字符串比较 */
export function isAuthDisabled(): boolean {
  return String(useRuntimeConfig().authDisabled) === 'true'
}

/** 免登录时使用的默认用户。查库结果缓存 60 秒，避免每个请求都多一次查询 */
let defaultUserCache: { user: SessionUser | null; at: number } | null = null
async function getDefaultUser(): Promise<SessionUser | null> {
  if (defaultUserCache && Date.now() - defaultUserCache.at < 60_000) return defaultUserCache.user
  const username = String(useRuntimeConfig().authDefaultUser || 'admin')
  const row = await prisma.user.findUnique({ where: { username } })
  const user: SessionUser | null = row && row.status === 'active'
    ? { id: row.id, username: row.username, nickname: row.nickname, role: row.role, permissions: row.permissions, groupId: row.groupId, optimizerCode: row.optimizerCode }
    : null
  defaultUserCache = { user, at: Date.now() }
  return user
}

export async function getSessionUser(event: H3Event): Promise<SessionUser | null> {
  if (event.context.user !== undefined) return event.context.user
  const token = getCookie(event, COOKIE)
  let user: SessionUser | null = null
  if (token && /^[a-f0-9]{64}$/.test(token)) {
    const raw = await useRedis().get(rk.session(token))
    user = raw ? (JSON.parse(raw) as SessionUser) : null
  }
  // 免登录：有有效会话时仍以会话为准（脚本和测试可以用登录接口换身份），没有会话才回落到默认用户
  if (!user && isAuthDisabled()) {
    user = await getDefaultUser()
    if (user) event.context.autoLogin = true
  }
  event.context.user = user
  return user
}

/** 要求登录；可选要求权限码 */
export async function requireUser(event: H3Event, permission?: string): Promise<SessionUser> {
  const user = await getSessionUser(event)
  if (!user) throw createError({ statusCode: 401, statusMessage: '未登录或登录已过期' })
  if (permission && !hasPermission(user, permission)) {
    throw createError({ statusCode: 403, statusMessage: `缺少权限：${permission}` })
  }
  return user
}

export function hasPermission(user: SessionUser, permission: string) {
  return user.role === 'admin' || user.permissions.includes('*') || user.permissions.includes(permission)
}

declare module 'h3' {
  interface H3EventContext {
    user?: SessionUser | null
    /** 本次请求的身份来自免登录的默认用户，不是真正的登录会话 */
    autoLogin?: boolean
  }
}
