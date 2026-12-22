import { randomBytes, createHash } from 'node:crypto'
import type { SessionUser } from '../../utils/auth'
import { runReportQuery, type ReportResult, type ReportSpec } from './report-query'

/**
 * 数据卡片与预览令牌（原 AiPreviewController + previewToken）。
 * 卡片只把前 N 行内联给前端；完整数据凭令牌重新查询。令牌存 Redis，绑定用户，30 分钟过期。
 * 前端不持有原始查询参数，避免篡改越权。
 */
export const DATA_CARD_MAX_ROWS = 50
export const PREVIEW_MAX_ROWS = 5000
const TOKEN_TTL_SECONDS = 30 * 60

export interface AiDataCard {
  cardId: string
  title: string
  domain: string
  total: number
  previewToken: string
  exportable: boolean
  columns: ReportResult['columns']
  rows: ReportResult['rows']
  inlinedRows: number
  truncated: boolean
  truncatedHint: string | null
}

interface TokenPayload {
  userId: number
  /** 可重放的查询规格（普通取数卡片） */
  spec: ReportSpec | null
  /** 加工后的结果（对比、诊断）：没有可重放的查询，直接保存全部行（最多 PREVIEW_MAX_ROWS） */
  snapshot?: { columns: ReportResult['columns']; rows: ReportResult['rows'] } | null
  title: string
}

export async function issuePreviewToken(userId: number, spec: ReportSpec | null, title: string, snapshot?: TokenPayload['snapshot']) {
  const token = randomBytes(24).toString('base64url')
  const payload: TokenPayload = { userId, spec, title, snapshot: snapshot ?? null }
  await useRedis().set(rk.previewToken(token), JSON.stringify(payload), 'EX', TOKEN_TTL_SECONDS)
  return token
}

export async function readPreviewToken(token: string, userId: number): Promise<TokenPayload> {
  const raw = await useRedis().get(rk.previewToken(token))
  if (!raw) throw createError({ statusCode: 410, statusMessage: 'PREVIEW_TOKEN_EXPIRED', data: { code: 4101 } })
  const payload = JSON.parse(raw) as TokenPayload
  if (payload.userId !== userId) throw createError({ statusCode: 403, statusMessage: '无权访问该数据' })
  return payload
}

/** 卡片 ID：按 step + domain + title 摘要生成，历史回显时重建出同一个值，保证表格级赞踩能对上 */
export function cardIdOf(step: number, domain: string, title: string) {
  return createHash('sha1').update(`${step}|${domain}|${title}`).digest('hex').slice(0, 16)
}

export async function buildDataCard(opts: { userId: number; step: number; title: string; result: ReportResult; processed?: boolean }): Promise<AiDataCard> {
  const { result } = opts
  const rows = result.rows.slice(0, DATA_CARD_MAX_ROWS)
  const truncated = result.total > rows.length
  const token = opts.processed
    ? await issuePreviewToken(opts.userId, null, opts.title, { columns: result.columns, rows: result.rows.slice(0, PREVIEW_MAX_ROWS) })
    : await issuePreviewToken(opts.userId, result.effectiveSpec, opts.title)
  return {
    cardId: cardIdOf(opts.step, result.effectiveSpec.domain, opts.title),
    title: opts.title,
    domain: result.effectiveSpec.domain,
    total: result.total,
    previewToken: token,
    exportable: true,
    columns: result.columns,
    rows,
    inlinedRows: rows.length,
    truncated,
    truncatedHint: truncated ? `共 ${result.total} 行，对话内只展示前 ${rows.length} 行，点开卡片查看全部或下载` : null
  }
}

/** 按令牌取完整数据：普通卡片重放查询（实时数据、受数据权限约束），加工卡片返回保存的行 */
export async function loadPreviewData(token: string, user: SessionUser) {
  const payload = await readPreviewToken(token, user.id)
  if (payload.snapshot) {
    const { columns, rows } = payload.snapshot
    return { title: payload.title, columns, rows, total: rows.length, truncated: false, summary: {} }
  }
  const result = await runReportQuery({ ...payload.spec!, topN: PREVIEW_MAX_ROWS }, user)
  return { title: payload.title, columns: result.columns, rows: result.rows, total: result.total, truncated: result.total > result.rows.length, summary: result.summary }
}

/** 把行数据转成 CSV（UTF-8 BOM，Excel 直接打开不乱码） */
export function toCsv(columns: ReportResult['columns'], rows: ReportResult['rows']) {
  const esc = (v: unknown) => {
    const s = v === null || v === undefined ? '' : String(v)
    // 防 CSV 公式注入：以 = + - @ 开头的文本加前导单引号
    const safe = /^[=+\-@]/.test(s) && Number.isNaN(Number(s)) ? `'${s}` : s
    return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
  }
  const lines = [columns.map(c => esc(c.name)).join(',')]
  for (const r of rows) lines.push(columns.map(c => esc(r[c.key])).join(','))
  return '\uFEFF' + lines.join('\n')
}
