/**
 * 轻加工后端的通用小工具。只用显式 import（不依赖 Nitro 自动导入），种子脚本和测试脚本也能直接用。
 */
import { createHash, randomBytes } from 'node:crypto'
import { isIP } from 'node:net'

/** 业务时区：日期筛选、默认素材名里的 MMdd、taskNo 都按北京时间 */
export const BIZ_TZ_OFFSET_MIN = 8 * 60

/** Date → 北京时间各字段 */
export function bizParts(d = new Date()) {
  const t = new Date(d.getTime() + BIZ_TZ_OFFSET_MIN * 60_000)
  const p2 = (n: number) => String(n).padStart(2, '0')
  return {
    yyyy: String(t.getUTCFullYear()), MM: p2(t.getUTCMonth() + 1), dd: p2(t.getUTCDate()),
    HH: p2(t.getUTCHours()), mm: p2(t.getUTCMinutes()), ss: p2(t.getUTCSeconds())
  }
}

/** yyyy-MM-dd（北京时间当天 0 点）→ UTC Date；格式不对返回 null */
export function bizDayStart(day: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day)
  if (!m) return null
  const utc = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  if (Number.isNaN(utc)) return null
  return new Date(utc - BIZ_TZ_OFFSET_MIN * 60_000)
}

/** 北京时间的「今天」yyyy-MM-dd，offsetDays 可为负 */
export function bizDay(offsetDays = 0, now = new Date()): string {
  const p = bizParts(new Date(now.getTime() + offsetDays * 86_400_000))
  return `${p.yyyy}-${p.MM}-${p.dd}`
}

const ALNUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
export function randomCode(n: number): string {
  const bytes = randomBytes(n)
  return Array.from(bytes, b => ALNUM[b % ALNUM.length]).join('')
}

/** 导出任务号：EXP + yyyyMMddHHmmss + 4 位 [A-Z0-9]（与原版一致） */
export function newExportTaskNo(now = new Date()): string {
  const p = bizParts(now)
  return `EXP${p.yyyy}${p.MM}${p.dd}${p.HH}${p.mm}${p.ss}${randomCode(4)}`
}

/** 字幕任务号：SR + yyyyMMddHHmmss + 8 位随机（与原版一致） */
export function newSubtitleTaskNo(now = new Date()): string {
  const p = bizParts(now)
  return `SR${p.yyyy}${p.MM}${p.dd}${p.HH}${p.mm}${p.ss}${randomBytes(4).toString('hex')}`
}

export function md5(s: string): string {
  return createHash('md5').update(s).digest('hex')
}

/** '50.00%' / '50' / 50 → 50；不能解析返回 NaN */
export function parsePercent(v: string | number | null | undefined): number {
  if (v === null || v === undefined) return Number.NaN
  if (typeof v === 'number') return v
  const s = v.trim().replace(/%$/, '')
  if (!s) return Number.NaN
  return Number(s)
}

export const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d
export const clamp = (n: number, a: number, b: number) => Math.min(b, Math.max(a, n))

export function isHttpUrl(u: string): boolean {
  return /^https?:\/\/[^\s]+$/i.test(u)
}

/**
 * 外部地址的最小 SSRF 防护：拒绝 localhost / 内网 / 链路本地等 IP 字面量主机（本站 /media 地址在调用前已经按本地文件处理）。
 * LIGHTEDIT_ALLOW_PRIVATE_URLS=true 时放行（内网部署、调试用）。主机名不做 DNS 解析。
 */
export function isAllowedExternalUrl(u: string): boolean {
  if (!isHttpUrl(u)) return false
  if (process.env.LIGHTEDIT_ALLOW_PRIVATE_URLS === 'true') return true
  let host: string
  try { host = new URL(u).hostname.replace(/^\[|\]$/g, '').toLowerCase() } catch { return false }
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return false
  const kind = isIP(host)
  if (kind === 4) {
    const [a, b] = host.split('.').map(Number) as [number, number]
    if (a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)) return false
  } else if (kind === 6) {
    if (host === '::1' || host === '::' || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80') || host.startsWith('::ffff:')) return false
  }
  return true
}

/** 去掉 query / hash（缓存 key 用） */
export function stripQuery(u: string): string {
  return u.split(/[?#]/)[0]!
}

/** 读取正整数环境变量 */
export function envInt(name: string, def: number, min = 0, max = Number.MAX_SAFE_INTEGER): number {
  const v = Number(process.env[name])
  return Number.isFinite(v) && process.env[name] !== '' && process.env[name] !== undefined ? Math.round(clamp(v, min, max)) : def
}

export function sleep(ms: number) {
  return new Promise(r => setTimeout(r, ms))
}

/** ISO 字符串（null 安全） */
export function iso(d: Date | null | undefined): string {
  return d ? d.toISOString() : ''
}

/** Prisma 唯一约束冲突 */
export function isUniqueViolation(e: unknown): boolean {
  return (e as { code?: string })?.code === 'P2002'
}
