/**
 * 数据分析助手的工具集（原 ai/capability/impl/*Capability）。
 * 每个工具：zod 入参 → 查库 → 返回给模型的精简 JSON；较大的取数结果另推送数据卡片给前端（不进模型上下文）。
 */
import { tool } from '@langchain/core/tools'
import type { RunnableConfig } from '@langchain/core/runnables'
import { z } from 'zod'
import dayjs from 'dayjs'
import type { SessionUser } from '../../utils/auth'
import { reportFilterSchema, reportSpecSchema, runReportQuery, metricName, type ReportResult } from './report-query'
import { buildDataCard, type AiDataCard } from './preview'

/** 每次运行注入到 config.configurable.copilot 的上下文 */
export interface CopilotToolContext {
  user: SessionUser
  emit: (chunk: Record<string, unknown>) => void
  nextStep: () => number
  cards: AiDataCard[]
  querySpecs: Array<{ cardId: string; title: string; spec: unknown }>
}

function ctxOf(config?: RunnableConfig): CopilotToolContext {
  const ctx = (config?.configurable as { copilot?: CopilotToolContext } | undefined)?.copilot
  if (!ctx) throw new Error('工具上下文缺失')
  return ctx
}

/** 给模型的行数上限：模型只需要看到足够得出结论的明细，全量在数据卡片里 */
const LLM_ROWS = 15

/** processed=true：对比、诊断等加工结果，预览时直接返回保存的行，不重放查询 */
async function emitCard(ctx: CopilotToolContext, title: string, result: ReportResult, processed = false) {
  if (!result.rows.length) return null
  const step = ctx.nextStep()
  const card = await buildDataCard({ userId: ctx.user.id, step, title, result, processed })
  ctx.cards.push(card)
  ctx.querySpecs.push({ cardId: card.cardId, title, spec: processed ? null : result.effectiveSpec })
  ctx.emit({ type: 'dataCard', step, dataCard: card })
  return card
}

function forLlm(result: ReportResult, extra: Record<string, unknown> = {}) {
  return JSON.stringify({
    rowCount: result.total,
    summary: result.summary,
    columns: result.columns.map(c => `${c.key}=${c.name}`),
    rows: result.rows.slice(0, LLM_ROWS),
    rowsNote: result.total > LLM_ROWS ? `只给出前 ${LLM_ROWS} 行，共 ${result.total} 行；完整数据已作为数据卡片展示给用户，合计请以 summary 为准，不要用明细自行累加` : undefined,
    effectiveQuery: { ...result.effectiveSpec, topN: undefined },
    ...extra
  })
}

const dateRange = {
  dateFrom: z.string().describe('开始日期 YYYY-MM-DD（含）'),
  dateTo: z.string().describe('结束日期 YYYY-MM-DD（含）')
}

// ------------------------------------------------------------------ 取数类

const queryReportData = tool(
  async (input, config) => {
    const ctx = ctxOf(config)
    const { title, ...spec } = input
    const result = await runReportQuery(spec, ctx.user)
    if (!result.rows.length && !result.summary.spend) {
      return JSON.stringify({ rowCount: 0, message: '该条件下没有数据。请确认时间范围、编码或名称是否正确（可先用 lookupDictionary 解析名称）' })
    }
    await emitCard(ctx, title, result)
    return forLlm(result)
  },
  {
    name: 'queryReportData',
    description:
      '查询投放报表明细或排行 Top-N。适用：「昨天消耗前 20 的短剧」「本周各优化师 ROI」「美国 TikTok 渠道各剧表现」「素材消耗排行」。' +
      '名称（剧名、优化师姓名、组名）要先用 lookupDictionary 解析成编码再传入 filters。',
    schema: reportSpecSchema.extend({ title: z.string().describe('数据卡片标题，如「昨天各短剧消耗 Top20」') })
  }
)

const getSummary = tool(
  async (input, config) => {
    const ctx = ctxOf(config)
    const result = await runReportQuery({ domain: 'ad', dimensions: [], metrics: ['spend', 'revenue', 'roi', 'installs', 'cpi', 'payUsers'], ...input }, ctx.user)
    return JSON.stringify({ summary: result.summary, metricNames: Object.fromEntries(Object.keys(result.summary).map(k => [k, metricName(k)])), effectiveQuery: result.effectiveSpec })
  },
  {
    name: 'getSummary',
    description: '查询全量汇总：总消耗、总收入、整体 ROI、安装、CPI、付费用户。适用：「本周总消耗和整体 ROI」「我昨天花了多少」。',
    schema: z.object({ ...dateRange, filters: reportFilterSchema.default({}) })
  }
)

const getTrend = tool(
  async (input, config) => {
    const ctx = ctxOf(config)
    const dims = ['date', ...(input.splitBy ? [input.splitBy] : [])]
    const result = await runReportQuery({ domain: 'ad', dimensions: dims, metrics: input.metrics, dateFrom: input.dateFrom, dateTo: input.dateTo, filters: input.filters, topN: 500 }, ctx.user)
    await emitCard(ctx, input.title, result)
    return forLlm(result)
  },
  {
    name: 'getTrend',
    description: '按天的趋势：消耗、ROI、CPI 等走势，可按渠道/国家拆分。适用：「这部剧近 7 天按天的消耗和 ROI」「最近两周加量节奏」。',
    schema: z.object({
      ...dateRange,
      metrics: z.array(z.enum(['spend', 'revenue', 'roi', 'installs', 'cpi', 'ctr', 'payUsers'])).default(['spend', 'roi']),
      splitBy: z.enum(['channel', 'country']).optional().describe('可选：再按渠道或国家拆分'),
      filters: reportFilterSchema.default({}),
      title: z.string().describe('数据卡片标题')
    })
  }
)

const compareByPeriod = tool(
  async (input, config) => {
    const ctx = ctxOf(config)
    const base = { domain: 'ad', metrics: ['spend', 'revenue', 'roi', 'installs', 'cpi'], filters: input.filters }
    const [cur, prev] = await Promise.all([
      runReportQuery({ ...base, dimensions: [input.attributeBy], dateFrom: input.currentFrom, dateTo: input.currentTo, topN: 200 }, ctx.user),
      runReportQuery({ ...base, dimensions: [input.attributeBy], dateFrom: input.previousFrom, dateTo: input.previousTo, topN: 200 }, ctx.user)
    ])
    const keyCol = cur.columns[0]!.key
    // 维度有「编码 + 名称」两列时用名称展示（drama / optimizer），否则就用编码本身
    const nameCol = cur.columns[1] && !base.metrics.includes(cur.columns[1].key) ? cur.columns[1].key : keyCol
    const prevMap = new Map(prev.rows.map(r => [String(r[keyCol]), r]))
    const totalDelta = (cur.summary.spend ?? 0) - (prev.summary.spend ?? 0)
    type Cell = string | number | null | undefined
    interface Contribution { object: Cell; code: Cell; currentSpend: Cell; previousSpend: Cell; spendDelta: number; currentRoi: Cell; previousRoi: Cell; isNew: boolean; shareOfChange: number | null }
    const contributions: Contribution[] = cur.rows.map(r => {
      const p = prevMap.get(String(r[keyCol]))
      const spendDelta = Number(r.spend ?? 0) - Number(p?.spend ?? 0)
      return {
        object: r[nameCol] ?? r[keyCol],
        code: r[keyCol],
        currentSpend: r.spend,
        previousSpend: p?.spend ?? 0,
        spendDelta: Math.round(spendDelta * 100) / 100,
        currentRoi: r.roi,
        previousRoi: p?.roi ?? null,
        isNew: !p,
        shareOfChange: totalDelta ? Math.round((spendDelta / totalDelta) * 1000) / 10 : null
      }
    })
    // 上期有、本期没有的对象（停投）也是变化来源
    for (const [k, p] of prevMap) {
      if (!cur.rows.some(r => String(r[keyCol]) === k)) {
        contributions.push({ object: p[nameCol] ?? k, code: k, currentSpend: 0, previousSpend: p.spend, spendDelta: -Number(p.spend ?? 0), currentRoi: null, previousRoi: p.roi, isNew: false, shareOfChange: totalDelta ? Math.round((-Number(p.spend ?? 0) / totalDelta) * 1000) / 10 : null })
      }
    }
    contributions.sort((a, b) => Math.abs(b.spendDelta) - Math.abs(a.spendDelta))
    const pct = (a: number | null | undefined, b: number | null | undefined) => (a != null && b ? Math.round(((a - b) / b) * 1000) / 10 : null)
    const top = contributions.slice(0, 10)
    const cardResult: ReportResult = {
      columns: [
        { key: 'object', name: '对象' }, { key: 'code', name: '编码' },
        { key: 'currentSpend', name: '本期消耗' }, { key: 'previousSpend', name: '上期消耗' },
        { key: 'spendDelta', name: '消耗变化' }, { key: 'shareOfChange', name: '变化贡献%' },
        { key: 'currentRoi', name: '本期ROI' }, { key: 'previousRoi', name: '上期ROI' }
      ],
      rows: contributions as never,
      total: contributions.length,
      summary: {},
      effectiveSpec: cur.effectiveSpec
    }
    await emitCard(ctx, input.title, cardResult, true)
    return JSON.stringify({
      current: cur.summary,
      previous: prev.summary,
      change: { spendPct: pct(cur.summary.spend, prev.summary.spend), revenuePct: pct(cur.summary.revenue, prev.summary.revenue), roiPct: pct(cur.summary.roi, prev.summary.roi) },
      topContributors: top,
      note: 'shareOfChange 为该对象对总消耗变化的贡献百分比；按绝对值排序'
    })
  },
  {
    name: 'compareByPeriod',
    description: '两个时段对比并做归因：「今天为什么下滑」「本周比上周 ROI 变化原因」「昨天和前天对比」。按指定维度找出贡献最大的变化对象。',
    schema: z.object({
      currentFrom: z.string().describe('本期开始 YYYY-MM-DD'),
      currentTo: z.string().describe('本期结束 YYYY-MM-DD'),
      previousFrom: z.string().describe('上期开始 YYYY-MM-DD'),
      previousTo: z.string().describe('上期结束 YYYY-MM-DD'),
      attributeBy: z.enum(['drama', 'optimizer', 'channel', 'country']).default('drama').describe('按哪个维度归因'),
      filters: reportFilterSchema.default({}),
      title: z.string().describe('数据卡片标题')
    })
  }
)

const compareByDimensions = tool(
  async (input, config) => {
    const ctx = ctxOf(config)
    const objectFilterKey = input.objectType === 'optimizer' ? 'optimizerCodes' : 'dramaCodes'
    const out: Record<string, unknown> = {}
    for (const dim of input.compareDimensions.slice(0, 3)) {
      const result = await runReportQuery({
        domain: 'ad',
        dimensions: [input.objectType, dim],
        metrics: ['spend', 'roi', 'cpi'],
        dateFrom: input.dateFrom,
        dateTo: input.dateTo,
        filters: { ...input.filters, [objectFilterKey]: input.objectCodes },
        topN: 60
      }, ctx.user)
      await emitCard(ctx, `${input.title}（按${dim}）`, result)
      out[dim] = result.rows.slice(0, 20)
    }
    return JSON.stringify({ byDimension: out })
  },
  {
    name: 'compareByDimensions',
    description: '同一组对象（优化师或短剧）在多个维度（国家、渠道、语言）上的差异对比。适用：「从国家、渠道对比 zzj 和 cpy」。',
    schema: z.object({
      objectType: z.enum(['optimizer', 'drama']),
      objectCodes: z.array(z.string()).min(1).max(5).describe('对象编码（优化师缩写或短剧编码）'),
      compareDimensions: z.array(z.enum(['country', 'channel', 'language'])).min(1).max(3),
      ...dateRange,
      filters: reportFilterSchema.default({}),
      title: z.string()
    })
  }
)

// ------------------------------------------------------------------ 字典类

const lookupDictionary = tool(
  async ({ entityType, keyword, limit }, config) => {
    const ctx = ctxOf(config)
    const kw = `%${keyword.trim()}%`
    if (entityType === 'optimizer') {
      const rows = await prisma.user.findMany({
        where: { role: 'optimizer', OR: [{ nickname: { contains: keyword.trim(), mode: 'insensitive' } }, { optimizerCode: { contains: keyword.trim().toLowerCase() } }] },
        select: { optimizerCode: true, nickname: true, group: { select: { name: true } } },
        take: limit
      })
      return JSON.stringify({ entityType, candidates: rows.map(r => ({ code: r.optimizerCode, name: r.nickname, group: r.group?.name })) })
    }
    if (entityType === 'drama') {
      // 完全同名（或编码完全一致）的排最前并标 exact，模型据此直接使用，不必再让用户在多语言版本里选
      const rows = await prisma.$queryRawUnsafe<{ code: string; name: string; genre: string; language: string; exact: boolean }[]>(
        `SELECT code, name, genre, language, (name = $3 OR code = $3 OR "nameEn" ILIKE $3) AS exact
           FROM "Drama" WHERE name ILIKE $1 OR code ILIKE $1 OR "nameEn" ILIKE $1
          ORDER BY (name = $3 OR code = $3 OR "nameEn" ILIKE $3) DESC, "releaseDate" DESC LIMIT $2`, kw, limit, keyword.trim().replace(/^《|》$/g, ''))
      const exact = rows.filter(r => r.exact)
      return JSON.stringify({ entityType, candidates: rows, ...(exact.length === 1 ? { useThis: exact[0], note: '有一个完全同名的候选，直接使用它，不用再问用户' } : {}) })
    }
    if (entityType === 'group') {
      const rows = await prisma.optimizerGroup.findMany({ where: { name: { contains: keyword.trim() } }, select: { id: true, name: true, line: true }, take: limit })
      return JSON.stringify({ entityType, candidates: rows })
    }
    void ctx
    return JSON.stringify({ entityType: 'channel', candidates: [{ code: 'tt', name: 'TikTok' }, { code: 'fb', name: 'Facebook' }, { code: 'gg', name: 'Google' }, { code: 'snap', name: 'Snapchat' }] })
  },
  {
    name: 'lookupDictionary',
    description: '把用户说的优化师姓名/缩写、剧名、分组名、渠道解析成确切编码。查询前遇到名称必须先调用它。结果里有 useThis（完全同名）时直接用它继续查询；没有完全同名且有多个候选时才向用户确认。',
    schema: z.object({
      entityType: z.enum(['optimizer', 'drama', 'group', 'channel']),
      keyword: z.string().describe('用户原话里的名称或缩写'),
      limit: z.number().int().min(1).max(20).default(10)
    })
  }
)

const listDimensionValues = tool(
  async ({ dimension }, config) => {
    const ctx = ctxOf(config)
    if (dimension === 'optimizer') {
      const where = ctx.user.role === 'optimizer' && ctx.user.groupId ? { role: 'optimizer', groupId: ctx.user.groupId } : { role: 'optimizer' }
      const rows = await prisma.user.findMany({ where, select: { optimizerCode: true, nickname: true, group: { select: { name: true } } } })
      return JSON.stringify({ dimension, values: rows.map(r => ({ code: r.optimizerCode, name: r.nickname, group: r.group?.name })) })
    }
    if (dimension === 'group') return JSON.stringify({ dimension, values: await prisma.optimizerGroup.findMany({ select: { name: true, line: true } }) })
    const col = { genre: 'genre', language: 'language', productLine: '"productLine"' }[dimension]
    const rows = await prisma.$queryRawUnsafe<{ v: string; n: number }[]>(`SELECT ${col} AS v, COUNT(*)::int AS n FROM "Drama" GROUP BY ${col} ORDER BY n DESC`)
    return JSON.stringify({ dimension, values: rows })
  },
  {
    name: 'listDimensionValues',
    description: '探查某个维度有哪些可选值：优化师列表、分组、题材、语言、产品线。',
    schema: z.object({ dimension: z.enum(['optimizer', 'group', 'genre', 'language', 'productLine']) })
  }
)

// ------------------------------------------------------------------ 诊断 / 预测 / 参考

/** 平台诊断口径（与知识库「关停与加量的规则口径」一致） */
const DIAGNOSE_RULES = { minSpend: 300, stopRoi: 0.5, shrinkRoi: 0.85, scaleRoi: 1.3, minCtr: 0.01 }

const diagnoseByRules = tool(
  async (input, config) => {
    const ctx = ctxOf(config)
    const result = await runReportQuery({ domain: 'ad', dimensions: [input.level], metrics: ['spend', 'revenue', 'roi', 'installs', 'ctr', 'payUsers'], dateFrom: input.dateFrom, dateTo: input.dateTo, filters: input.filters, topN: 100 }, ctx.user)
    const r = DIAGNOSE_RULES
    const verdicts = result.rows.map(row => {
      const spend = Number(row.spend ?? 0)
      const roi = Number(row.roi ?? 0)
      const ctr = Number(row.ctr ?? 0)
      const pay = Number(row.payUsers ?? 0)
      let action = '维稳'
      const reasons: string[] = []
      if (spend >= r.minSpend && roi < r.stopRoi) { action = '关停'; reasons.push(`ROI ${roi.toFixed(2)} < 关停线 ${r.stopRoi}`) }
      else if (spend >= r.minSpend && pay === 0) { action = '关停'; reasons.push('花费达标但没有出单') }
      else if (roi < r.shrinkRoi) { action = '缩量'; reasons.push(`ROI ${roi.toFixed(2)} < 缩量线 ${r.shrinkRoi}`) }
      else if (roi >= r.scaleRoi && ctr >= r.minCtr) { action = '加量'; reasons.push(`ROI ${roi.toFixed(2)} ≥ ${r.scaleRoi} 且 CTR ${(ctr * 100).toFixed(2)}%`) }
      if (spend < r.minSpend && action !== '加量') reasons.push(`花费 ${spend} 未达判断门槛 ${r.minSpend}，结论置信度低`)
      return { ...row, action, reasons: reasons.join('；') }
    })
    const cardResult: ReportResult = { ...result, columns: [...result.columns, { key: 'action', name: '建议' }, { key: 'reasons', name: '依据' }], rows: verdicts as never }
    await emitCard(ctx, input.title, cardResult, true)
    const counts = verdicts.reduce<Record<string, number>>((m, v) => ((m[v.action] = (m[v.action] ?? 0) + 1), m), {})
    return JSON.stringify({ rules: r, counts, items: verdicts.slice(0, LLM_ROWS) })
  },
  {
    name: 'diagnoseByRules',
    description: '按平台规则口径判断对象应「关停 / 缩量 / 加量 / 维稳」（阈值固定，不需要传）。适用：「这批剧该关还是该加量」「帮我诊断昨天的优化师」。',
    // 阈值不开放给模型：实测本地模型会自行编造阈值（如关停线 1.5），导致全部判为关停
    schema: z.object({
      level: z.enum(['drama', 'optimizer', 'country', 'channel']).default('drama'),
      ...dateRange,
      filters: reportFilterSchema.default({}),
      title: z.string()
    })
  }
)

const predictDramaPerformance = tool(
  async ({ dramaCode }) => {
    const drama = await prisma.drama.findUnique({ where: { code: dramaCode } })
    if (!drama) return JSON.stringify({ error: `短剧 ${dramaCode} 不存在` })
    // 同题材、同语言、已上线超过 14 天的剧，取上线后前 14 天的表现作为参照
    const peerQuery = (sameLanguage: boolean) => prisma.$queryRawUnsafe<{ code: string; name: string; language: string; spend: number; roi: number | null }[]>(
      `SELECT d.code, d.name, d.language, SUM(r.spend)::float8 AS spend,
              CASE WHEN SUM(r.spend) > 0 THEN (SUM(r.revenue) / SUM(r.spend))::float8 END AS roi
         FROM "Drama" d JOIN "AdDailyReport" r ON r."dramaId" = d.id
        WHERE d.genre = $1 AND ($2::text IS NULL OR d.language = $2) AND d.code <> $3
          AND r."statDate" BETWEEN d."releaseDate" AND d."releaseDate" + 13
        GROUP BY d.code, d.name, d.language HAVING SUM(r.spend) > 0`, drama.genre, sameLanguage ? drama.language : null, dramaCode)
    // 同题材同语言不足 3 部时，扩大到同题材所有语言（可信度降为 LOW）
    let peers = await peerQuery(true)
    let method = '同题材同语言历史剧上线后前 14 天表现的四分位区间'
    let widened = false
    if (peers.length < 3) {
      peers = await peerQuery(false)
      method = `同题材（不限语言）历史剧上线后前 14 天表现的四分位区间；同语言（${drama.language}）样本不足，已扩大范围`
      widened = true
    }
    if (!peers.length) return JSON.stringify({ dramaCode, confidence: 'LOW', message: '同题材的历史剧都没有投放数据，无法预测' })
    const sorted = (xs: number[]) => [...xs].sort((a, b) => a - b)
    const q = (xs: number[], p: number) => xs[Math.min(xs.length - 1, Math.max(0, Math.round((xs.length - 1) * p)))]!
    const spends = sorted(peers.map(p => p.spend))
    const rois = sorted(peers.map(p => p.roi ?? 0))
    const roiMid = q(rois, 0.5)
    return JSON.stringify({
      drama: { code: drama.code, name: drama.name, genre: drama.genre, language: drama.language },
      peerCount: peers.length,
      first14DaysSpendRange: [Math.round(q(spends, 0.25)), Math.round(q(spends, 0.75))],
      first14DaysRoiRange: [Number(q(rois, 0.25).toFixed(2)), Number(q(rois, 0.75).toFixed(2))],
      paybackDaysEstimate: roiMid > 0 ? Math.ceil(14 / roiMid) : null,
      confidence: widened ? 'LOW' : peers.length >= 6 ? 'HIGH' : peers.length >= 3 ? 'MEDIUM' : 'LOW',
      peers: peers.slice(0, 8),
      method
    })
  },
  {
    name: 'predictDramaPerformance',
    description: '新剧投放前预测：基于同题材同语言历史剧，给出前 14 天消耗区间、ROI 区间、回本周期估计与可信度。',
    schema: z.object({ dramaCode: z.string() })
  }
)

const analyzeMaterialReference = tool(
  async ({ dramaCode, mode, days }) => {
    const drama = await prisma.drama.findUnique({ where: { code: dramaCode } })
    if (!drama) return JSON.stringify({ error: `短剧 ${dramaCode} 不存在` })
    const since = dayjs().subtract(days, 'day').format('YYYY-MM-DD')
    const cond = mode === 'self' ? 'd.code = $1' : 'd.genre = $1 AND d.code <> $2'
    const args = mode === 'self' ? [dramaCode, since] : [drama.genre, dramaCode, since]
    const sinceParam = `$${args.length}`
    const rows = await prisma.$queryRawUnsafe<Record<string, unknown>[]>(
      `SELECT mt.code, mt.name, mt.type, d.name AS "dramaName", mt."aiAnalysis",
              SUM(r.spend)::float8 AS spend,
              CASE WHEN SUM(r.spend) > 0 THEN (SUM(r.revenue) / SUM(r.spend))::float8 END AS roi
         FROM "Material" mt JOIN "Drama" d ON d.id = mt."dramaId"
         JOIN "MaterialDailyReport" r ON r."materialId" = mt.id
        WHERE ${cond} AND r."statDate" >= ${sinceParam}::date
        GROUP BY mt.id, d.name ORDER BY spend DESC LIMIT 20`, ...args)
    return JSON.stringify({ mode, drama: drama.name, materials: rows })
  },
  {
    name: 'analyzeMaterialReference',
    description: '素材参考：本剧高消耗素材（mode=self）或同题材爆款素材（mode=similar）的 AI 内容分析（冲突、情绪、叙事、开场钩子、BGM）。新剧只能用 similar。',
    schema: z.object({ dramaCode: z.string(), mode: z.enum(['self', 'similar']).default('self'), days: z.number().int().min(1).max(90).default(30) })
  }
)

const referenceSameIpHighlights = tool(
  async ({ dramaCode }) => {
    const drama = await prisma.drama.findUnique({ where: { code: dramaCode } })
    if (!drama?.ipName) return JSON.stringify({ message: '该剧没有关联 IP 或不存在' })
    const rows = await prisma.highlightPoint.findMany({
      where: { drama: { ipName: drama.ipName, code: { not: dramaCode } } },
      include: { drama: { select: { code: true, name: true, language: true } } },
      orderBy: { score: 'desc' },
      take: 15
    })
    return JSON.stringify({ ipName: drama.ipName, highlights: rows.map(h => ({ drama: h.drama.name, language: h.drama.language, episode: h.episode, start: h.startSec, end: h.endSec, score: h.score, summary: h.summary })) })
  },
  {
    name: 'referenceSameIpHighlights',
    description: '同一 IP 下其他版本（其他语言）的高光剪辑点参考，用于新版本剪辑选段。',
    schema: z.object({ dramaCode: z.string() })
  }
)

const searchKnowledgeBase = tool(
  async ({ query }) => {
    const terms = query.split(/[\s,，。？?]+/).filter(t => t.length >= 2).slice(0, 6)
    if (!terms.length) terms.push(query)
    const conds = terms.map((_, i) => `(title ILIKE $${i + 1} OR content ILIKE $${i + 1} OR $${terms.length + i + 1} = ANY(keywords))`)
    const rows = await prisma.$queryRawUnsafe<{ title: string; category: string; content: string; hits: number }[]>(
      `SELECT title, category, content, (${conds.map(c => `(CASE WHEN ${c} THEN 1 ELSE 0 END)`).join(' + ')})::int AS hits
         FROM "KnowledgeDoc" WHERE ${conds.join(' OR ')} ORDER BY hits DESC LIMIT 4`,
      ...terms.map(t => `%${t}%`), ...terms)
    if (!rows.length) return JSON.stringify({ rowCount: 0, message: '知识库没有相关内容，请如实告知用户并建议联系对应负责人' })
    return JSON.stringify({ rowCount: rows.length, rows: rows.map(r => ({ title: r.title, category: r.category, content: r.content.slice(0, 1200) })) })
  },
  {
    name: 'searchKnowledgeBase',
    description: '检索内部知识库：创编报错码、权限申请、素材上传失败、投放制度与操作手册。适用：「素材上传报 40002 怎么办」「怎么申请账户权限」。',
    schema: z.object({ query: z.string() })
  }
)

export const copilotTools = [
  queryReportData, getSummary, getTrend, compareByPeriod, compareByDimensions,
  lookupDictionary, listDimensionValues, diagnoseByRules, predictDramaPerformance,
  analyzeMaterialReference, referenceSameIpHighlights, searchKnowledgeBase
]

/** 工具中文名（前端步骤展示） */
export const TOOL_LABELS: Record<string, string> = {
  queryReportData: '查询报表',
  getSummary: '查询汇总',
  getTrend: '查询趋势',
  compareByPeriod: '时段对比归因',
  compareByDimensions: '多维对比',
  lookupDictionary: '解析名称',
  listDimensionValues: '查看可选值',
  diagnoseByRules: '规则诊断',
  predictDramaPerformance: '新剧预测',
  analyzeMaterialReference: '素材参考',
  referenceSameIpHighlights: '同 IP 高光参考',
  searchKnowledgeBase: '检索知识库'
}
