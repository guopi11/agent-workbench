/**
 * 不依赖 Redis / Ollama 的数据库验证：执行迁移 SQL → 种子数据 → 调用报表查询与画布逻辑。
 * 用法：DATABASE_URL=... npx tsx scripts/verify-db.ts
 */
import 'dotenv/config'
import { readFileSync } from 'node:fs'
import { execSync } from 'node:child_process'
import pg from 'pg'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '../server/generated/prisma/client'

const url = process.env.DATABASE_URL!
let failed = 0
const ok = (name: string, cond: unknown, detail?: unknown) => {
  if (cond) console.log(`  ✓ ${name}`)
  else { failed++; console.log(`  ✗ ${name}`, detail === undefined ? '' : JSON.stringify(detail).slice(0, 500)) }
}

async function main() {
  console.log('[1] 执行迁移')
  const client = new pg.Client({ connectionString: url })
  await client.connect()
  await client.query(readFileSync(new URL('../prisma/migrations/20261201000000_init/migration.sql', import.meta.url), 'utf8'))
  await client.end()
  ok('迁移 SQL 执行成功', true)

  console.log('[2] 写入种子数据')
  execSync('npx tsx prisma/seed.ts', { stdio: 'inherit', env: process.env })

  // 让服务端模块里的自动导入（prisma / useRedis / createError）在脚本里可用
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url, max: 1 }) })
  Object.assign(globalThis, {
    prisma,
    createError: (o: { statusCode: number; statusMessage: string }) => Object.assign(new Error(o.statusMessage), o),
    useRuntimeConfig: () => ({ databaseUrl: url })
  })
  const { runReportQuery } = await import('../server/agent/copilot/report-query')

  console.log('[3] 报表查询')
  const users = Object.fromEntries((await prisma.user.findMany()).map(u => [u.username, { id: u.id, username: u.username, nickname: u.nickname, role: u.role, permissions: u.permissions, groupId: u.groupId, optimizerCode: u.optimizerCode }]))
  const d = (n: number) => { const x = new Date(); x.setUTCDate(x.getUTCDate() - n); return x.toISOString().slice(0, 10) }

  const top = await runReportQuery({ dimensions: ['drama'], metrics: ['spend', 'revenue', 'roi', 'payUsers'], dateFrom: d(1), dateTo: d(1), topN: 5 }, users.ops!)
  ok('观察者：昨天消耗 Top5', top.rows.length === 5 && Number(top.rows[0]!.spend) >= Number(top.rows[1]!.spend), top.rows)
  console.log('    ', top.rows.map(r => `${r.dramaName} $${r.spend} ROI ${Number(r.roi).toFixed(2)}`).join(' | '))
  ok('summary 为全量合计', (top.summary.spend ?? 0) > top.rows.reduce((s, r) => s + Number(r.spend), 0) * 0.99, top.summary)

  const mine = await runReportQuery({ dimensions: ['optimizerGroup'], metrics: ['spend'], dateFrom: d(7), dateTo: d(1) }, users.zzj!)
  ok('优化师只能看到本组数据', mine.rows.length === 1 && mine.rows[0]!.groupName === '福州春风组', mine.rows)

  const all = await runReportQuery({ dimensions: ['optimizerGroup'], metrics: ['spend'], dateFrom: d(7), dateTo: d(1) }, users.ops!)
  ok('观察者能看到所有分组', all.rows.length === 2, all.rows)

  const trend = await runReportQuery({ dimensions: ['date'], metrics: ['spend', 'roi'], dateFrom: d(7), dateTo: d(1), filters: { dramaCodes: ['861010'] }, topN: 100 }, users.ops!)
  ok('按天趋势按日期升序', trend.rows.length === 7 && String(trend.rows[0]!.statDate) < String(trend.rows[6]!.statDate), trend.rows)
  const last = Number(trend.rows.at(-1)!.spend), prevDay = Number(trend.rows.at(-2)!.spend)
  ok('861010 昨天明显下滑（种子数据埋点）', last < prevDay * 0.75, { last, prevDay })

  const filtered = await runReportQuery({ dimensions: ['country', 'channel'], metrics: ['spend', 'ctr', 'cpi'], dateFrom: d(7), dateTo: d(1), filters: { optimizerCodes: ['zzj'], channels: ['tt'], countries: ['US'] } }, users.ops!)
  ok('多条件过滤', filtered.rows.every(r => r.country === 'US' && r.channel === 'tt'), filtered.rows)

  const material = await runReportQuery({ domain: 'material', dimensions: ['material'], metrics: ['spend', 'roi', 'ctr'], dateFrom: d(7), dateTo: d(1), topN: 10 }, users.ops!)
  ok('素材域排行', material.rows.length === 10, material.rows.slice(0, 2))

  let rejected = false
  try { await runReportQuery({ dimensions: ['drama; DROP TABLE "User"'], dateFrom: d(1), dateTo: d(1) }, users.ops!) } catch { rejected = true }
  ok('非法维度被拒绝（不拼接 SQL）', rejected)
  const injected = await runReportQuery({ dimensions: ['drama'], dateFrom: d(1), dateTo: d(1), filters: { dramaCodes: ["860282' OR '1'='1"] } }, users.ops!)
  ok('过滤值参数化', injected.rows.length === 0, injected.rows)

  console.log('[4] 知识库与字典 SQL')
  const terms = ['40002', '上传']
  const conds = terms.map((_, i) => `(title ILIKE $${i + 1} OR content ILIKE $${i + 1} OR $${terms.length + i + 1} = ANY(keywords))`)
  const kb = await prisma.$queryRawUnsafe<Array<{ title: string }>>(`SELECT title FROM "KnowledgeDoc" WHERE ${conds.join(' OR ')} LIMIT 4`, ...terms.map(t => `%${t}%`), ...terms)
  ok('知识库检索', kb.some(r => r.title.includes('40002')), kb)

  console.log('[5] 预测 SQL')
  const peers = await prisma.$queryRawUnsafe<Array<{ code: string }>>(
    `SELECT d.code FROM "Drama" d JOIN "AdDailyReport" r ON r."dramaId" = d.id
      WHERE d.genre = $1 AND d.language = $2 AND d.code <> $3 AND r."statDate" BETWEEN d."releaseDate" AND d."releaseDate" + 13
      GROUP BY d.code HAVING SUM(r.spend) > 0`, '复仇', 'pt', '864200')
  ok('新剧预测的同类剧查询可执行', Array.isArray(peers), peers)

  console.log('[6] 生成 worker 的领取 SQL')
  const claimed = await prisma.$queryRawUnsafe<Array<{ id: string }>>(
    `UPDATE "GenerateResult" SET status = 'generating' WHERE id IN (SELECT id FROM "GenerateResult" WHERE status = 'queued' AND placed = true ORDER BY "createdAt" LIMIT 10 FOR UPDATE SKIP LOCKED) RETURNING id`)
  ok('FOR UPDATE SKIP LOCKED 可执行', Array.isArray(claimed))

  await prisma.$disconnect()
  console.log(failed ? `\n失败 ${failed} 项` : '\n全部通过')
  process.exit(failed ? 1 : 0)
}

main().catch(e => { console.error(e); process.exit(1) })
