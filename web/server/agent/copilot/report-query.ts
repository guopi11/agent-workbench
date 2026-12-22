/**
 * 报表取数底座：所有取数类工具（queryReportData / getSummary / getTrend / compare*）和预览接口共用。
 * 对应原项目 AiDataQueryService + CampaignAiReportMapper.xml。
 *
 * 安全：维度与指标走白名单映射成 SQL 片段，所有过滤值都是参数化绑定（$1..$n），不拼接用户输入。
 */
import { z } from 'zod'
import type { SessionUser } from '../../utils/auth'

export const DOMAINS = ['ad', 'material'] as const
export const AD_DIMENSIONS = ['drama', 'optimizer', 'optimizerGroup', 'channel', 'country', 'date', 'genre', 'language', 'productLine'] as const
export const MATERIAL_DIMENSIONS = ['material', 'drama', 'designer', 'date'] as const
export const METRICS = ['spend', 'revenue', 'roi', 'impressions', 'clicks', 'ctr', 'installs', 'cpi', 'payUsers'] as const
export type Metric = (typeof METRICS)[number]

export const reportFilterSchema = z.object({
  dramaCodes: z.array(z.string()).optional().describe('短剧编码列表，如 ["860282"]'),
  optimizerCodes: z.array(z.string()).optional().describe('优化师缩写列表，如 ["zzj"]'),
  groupNames: z.array(z.string()).optional().describe('优化师分组名，如 ["福州春风组"]'),
  channels: z.array(z.enum(['tt', 'fb', 'gg', 'snap'])).optional().describe('渠道：tt=TikTok fb=Facebook gg=Google snap=Snapchat'),
  countries: z.array(z.string()).optional().describe('国家代码，如 ["US","BR"]'),
  genres: z.array(z.string()).optional().describe('题材，如 ["复仇","甜宠"]'),
  languages: z.array(z.string()).optional().describe('语言，如 ["en","es"]'),
  materialCodes: z.array(z.string()).optional().describe('素材编码（仅 material 域）')
})

export const reportSpecSchema = z.object({
  domain: z.enum(DOMAINS).default('ad').describe('数据域：ad=广告投放数据（短剧/优化师/渠道/国家），material=素材数据'),
  dimensions: z.array(z.string()).default([]).describe('分组维度。ad 域可选 drama/optimizer/optimizerGroup/channel/country/date/genre/language/productLine；material 域可选 material/drama/designer/date。为空表示只要合计'),
  metrics: z.array(z.enum(METRICS)).default(['spend', 'revenue', 'roi']).describe('指标：spend 消耗, revenue 收入, roi, impressions 展示, clicks 点击, ctr, installs 安装, cpi, payUsers 付费用户'),
  dateFrom: z.string().describe('开始日期 YYYY-MM-DD（含）'),
  dateTo: z.string().describe('结束日期 YYYY-MM-DD（含）'),
  filters: reportFilterSchema.default({}),
  sortBy: z.enum(METRICS).optional().describe('排序指标，默认 spend'),
  sortOrder: z.enum(['desc', 'asc']).default('desc'),
  topN: z.number().int().min(1).max(5000).default(20).describe('返回行数上限')
})
export type ReportSpec = z.infer<typeof reportSpecSchema>

export interface ReportColumn {
  key: string
  name: string
}
export interface ReportResult {
  columns: ReportColumn[]
  rows: Record<string, string | number | null>[]
  /** 分组后的总行数（不受 topN 限制） */
  total: number
  /** 全量合计（不受 topN 限制），供模型引用总数，避免用前 N 行自行累加 */
  summary: Record<string, number | null>
  effectiveSpec: ReportSpec
}

const DIM_SQL: Record<string, { select: string[]; group: string[]; columns: ReportColumn[] }> = {
  drama: { select: ['d.code AS "dramaCode"', 'd.name AS "dramaName"'], group: ['d.code', 'd.name'], columns: [{ key: 'dramaCode', name: '短剧编码' }, { key: 'dramaName', name: '短剧' }] },
  optimizer: { select: ['u."optimizerCode" AS "optimizerCode"', 'u.nickname AS "optimizerName"'], group: ['u."optimizerCode"', 'u.nickname'], columns: [{ key: 'optimizerCode', name: '优化师缩写' }, { key: 'optimizerName', name: '优化师' }] },
  optimizerGroup: { select: ['g.name AS "groupName"'], group: ['g.name'], columns: [{ key: 'groupName', name: '分组' }] },
  channel: { select: ['r.channel AS "channel"'], group: ['r.channel'], columns: [{ key: 'channel', name: '渠道' }] },
  country: { select: ['r.country AS "country"'], group: ['r.country'], columns: [{ key: 'country', name: '国家' }] },
  date: { select: [`to_char(r."statDate", 'YYYY-MM-DD') AS "statDate"`], group: ['r."statDate"'], columns: [{ key: 'statDate', name: '日期' }] },
  genre: { select: ['d.genre AS "genre"'], group: ['d.genre'], columns: [{ key: 'genre', name: '题材' }] },
  language: { select: ['d.language AS "language"'], group: ['d.language'], columns: [{ key: 'language', name: '语言' }] },
  productLine: { select: ['d."productLine" AS "productLine"'], group: ['d."productLine"'], columns: [{ key: 'productLine', name: '产品线' }] }
}
const MATERIAL_DIM_SQL: Record<string, { select: string[]; group: string[]; columns: ReportColumn[] }> = {
  material: { select: ['mt.code AS "materialCode"', 'mt.name AS "materialName"', 'mt.type AS "materialType"'], group: ['mt.code', 'mt.name', 'mt.type'], columns: [{ key: 'materialCode', name: '素材编码' }, { key: 'materialName', name: '素材' }, { key: 'materialType', name: '类型' }] },
  drama: DIM_SQL.drama!,
  designer: { select: ['des.nickname AS "designerName"'], group: ['des.nickname'], columns: [{ key: 'designerName', name: '设计师' }] },
  date: { select: [`to_char(r."statDate", 'YYYY-MM-DD') AS "statDate"`], group: ['r."statDate"'], columns: [{ key: 'statDate', name: '日期' }] }
}

const METRIC_SQL: Record<Metric, { sql: string; name: string }> = {
  spend: { sql: 'SUM(r.spend)::float8', name: '消耗($)' },
  revenue: { sql: 'SUM(r.revenue)::float8', name: '收入($)' },
  roi: { sql: 'CASE WHEN SUM(r.spend) > 0 THEN (SUM(r.revenue) / SUM(r.spend))::float8 END', name: 'ROI' },
  impressions: { sql: 'SUM(r.impressions)::float8', name: '展示' },
  clicks: { sql: 'SUM(r.clicks)::float8', name: '点击' },
  ctr: { sql: 'CASE WHEN SUM(r.impressions) > 0 THEN (SUM(r.clicks)::numeric / SUM(r.impressions))::float8 END', name: 'CTR' },
  installs: { sql: 'SUM(r.installs)::float8', name: '安装' },
  cpi: { sql: 'CASE WHEN SUM(r.installs) > 0 THEN (SUM(r.spend) / SUM(r.installs))::float8 END', name: 'CPI($)' },
  payUsers: { sql: 'SUM(r."payUsers")::float8', name: '付费用户' }
}
const MATERIAL_METRICS: Metric[] = ['spend', 'revenue', 'roi', 'impressions', 'clicks', 'ctr', 'installs', 'cpi']

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

class Params {
  values: unknown[] = []
  add(v: unknown) {
    this.values.push(v)
    return `$${this.values.length}`
  }
}

/** 数据权限：投放者只能看到本组数据（对应原 @AppDataScope），观察者/管理员看全部 */
function applyDataScope(user: SessionUser, where: string[], p: Params, domain: string) {
  if (domain !== 'ad') return
  if (user.role === 'optimizer') {
    if (user.groupId) where.push(`u."groupId" = ${p.add(user.groupId)}`)
    else where.push(`r."optimizerId" = ${p.add(user.id)}`)
  }
}

function round(v: unknown): number | null {
  if (v === null || v === undefined) return null
  const n = Number(v)
  if (!Number.isFinite(n)) return null
  return Math.round(n * 10000) / 10000
}

export function normalizeSpec(input: unknown): ReportSpec {
  const spec = reportSpecSchema.parse(input)
  if (!DATE_RE.test(spec.dateFrom) || !DATE_RE.test(spec.dateTo)) {
    throw new Error('日期格式必须是 YYYY-MM-DD')
  }
  if (spec.dateFrom > spec.dateTo) [spec.dateFrom, spec.dateTo] = [spec.dateTo, spec.dateFrom]
  const dimMap = spec.domain === 'material' ? MATERIAL_DIM_SQL : DIM_SQL
  const bad = spec.dimensions.filter(d => !dimMap[d])
  if (bad.length) throw new Error(`不支持的维度：${bad.join(',')}；${spec.domain} 域可选 ${Object.keys(dimMap).join('/')}`)
  if (spec.domain === 'material') spec.metrics = spec.metrics.filter(m => MATERIAL_METRICS.includes(m))
  if (!spec.metrics.length) spec.metrics = ['spend', 'revenue', 'roi']
  return spec
}

export async function runReportQuery(input: unknown, user: SessionUser): Promise<ReportResult> {
  const spec = normalizeSpec(input)
  const isMaterial = spec.domain === 'material'
  const dimMap = isMaterial ? MATERIAL_DIM_SQL : DIM_SQL
  const p = new Params()
  const where: string[] = [`r."statDate" BETWEEN ${p.add(spec.dateFrom)}::date AND ${p.add(spec.dateTo)}::date`]
  const f = spec.filters
  const inList = (col: string, vals?: string[]) => {
    if (vals?.length) where.push(`${col} = ANY(${p.add(vals)}::text[])`)
  }
  inList('d.code', f.dramaCodes)
  inList('d.genre', f.genres)
  inList('d.language', f.languages)
  if (isMaterial) {
    inList('mt.code', f.materialCodes)
  } else {
    inList('u."optimizerCode"', f.optimizerCodes)
    inList('g.name', f.groupNames)
    inList('r.channel', f.channels)
    inList('r.country', f.countries)
  }
  applyDataScope(user, where, p, spec.domain)

  const from = isMaterial
    ? `"MaterialDailyReport" r JOIN "Material" mt ON mt.id = r."materialId" JOIN "Drama" d ON d.id = mt."dramaId" LEFT JOIN "User" des ON des.id = mt."designerId"`
    : `"AdDailyReport" r JOIN "Drama" d ON d.id = r."dramaId" JOIN "User" u ON u.id = r."optimizerId" LEFT JOIN "OptimizerGroup" g ON g.id = u."groupId"`

  const dimSelect = spec.dimensions.flatMap(d => dimMap[d]!.select)
  const dimGroup = spec.dimensions.flatMap(d => dimMap[d]!.group)
  const metricSelect = spec.metrics.map(m => `${METRIC_SQL[m].sql} AS "${m}"`)
  const whereSql = where.join(' AND ')
  const sortBy = spec.sortBy && spec.metrics.includes(spec.sortBy) ? spec.sortBy : spec.dimensions.includes('date') && !spec.sortBy ? null : (spec.sortBy ?? 'spend')
  const sortExpr = sortBy ? `${METRIC_SQL[sortBy].sql} ${spec.sortOrder === 'asc' ? 'ASC' : 'DESC'} NULLS LAST` : `r."statDate" ASC`

  const summaryMetrics = isMaterial ? MATERIAL_METRICS : (Object.keys(METRIC_SQL) as Metric[])
  const summarySql = `SELECT ${summaryMetrics.map(m => `${METRIC_SQL[m].sql} AS "${m}"`).join(', ')} FROM ${from} WHERE ${whereSql}`

  let rows: Record<string, unknown>[] = []
  let total = 0
  if (dimGroup.length) {
    const limit = p.add(spec.topN)
    const sql = `SELECT ${[...dimSelect, ...metricSelect, 'COUNT(*) OVER()::int AS "__total"'].join(', ')}
      FROM ${from} WHERE ${whereSql}
      GROUP BY ${dimGroup.join(', ')}
      ORDER BY ${sortExpr}
      LIMIT ${limit}`
    rows = await prisma.$queryRawUnsafe<Record<string, unknown>[]>(sql, ...p.values)
    total = Number(rows[0]?.__total ?? 0)
  }
  const summaryValues = p.values.slice(0, dimGroup.length ? -1 : undefined)
  const [summaryRow] = await prisma.$queryRawUnsafe<Record<string, unknown>[]>(summarySql, ...summaryValues)

  const columns: ReportColumn[] = [
    ...spec.dimensions.flatMap(d => dimMap[d]!.columns),
    ...spec.metrics.map(m => ({ key: m, name: METRIC_SQL[m].name }))
  ]
  const cleanRows = rows.map(r => {
    const out: Record<string, string | number | null> = {}
    for (const c of columns) {
      const v = r[c.key]
      out[c.key] = typeof v === 'number' || (spec.metrics as string[]).includes(c.key) ? round(v) : (v as string | null) ?? null
    }
    return out
  })
  const summary: Record<string, number | null> = {}
  for (const m of summaryMetrics) summary[m] = round(summaryRow?.[m])
  if (!dimGroup.length) total = summary.spend ? 1 : 0

  return { columns, rows: cleanRows, total, summary, effectiveSpec: spec }
}

export function metricName(m: string) {
  return METRIC_SQL[m as Metric]?.name ?? m
}
