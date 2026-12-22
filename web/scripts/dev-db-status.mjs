// 查看主库与三个开发库的状态：是否存在、已执行的迁移、关键表行数。用法：node scripts/dev-db-status.mjs [输出文件]
import fs from 'node:fs'
import pg from 'pg'

const base = 'postgresql://agent:agent@127.0.0.1:5432/'
const out = []
const admin = new pg.Client({ connectionString: base + 'agent' })
await admin.connect()
const dbs = (await admin.query("SELECT datname FROM pg_database WHERE datname LIKE 'agent%' ORDER BY 1")).rows.map(r => r.datname)
out.push(`databases: ${dbs.join(', ')}`)
await admin.end()
for (const db of ['agent', 'agent_s1', 'agent_s2', 'agent_s3']) {
  if (!dbs.includes(db)) { out.push(`${db}: 不存在`); continue }
  const c = new pg.Client({ connectionString: base + db })
  await c.connect()
  try {
    const mig = (await c.query('SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL ORDER BY 1')).rows.map(r => r.migration_name)
    const counts = []
    for (const t of ['User', 'MediaFile', 'DramaEpisode', 'BgmPersonalRecord', 'FontTemplate', 'MaterialPreroll', 'Language', 'ProductLine']) {
      try { counts.push(`${t}=${(await c.query(`SELECT COUNT(*)::int n FROM "${t}"`)).rows[0].n}`) } catch { counts.push(`${t}=-`) }
    }
    try { counts.push(`MaterialWithVideo=${(await c.query('SELECT COUNT(*)::int n FROM "Material" WHERE "videoUrl" IS NOT NULL')).rows[0].n}`) } catch { /* 旧库 */ }
    out.push(`${db}: migrations=[${mig.join(', ')}] ${counts.join(' ')}`)
  } catch (e) {
    out.push(`${db}: ${e.message}`)
  } finally {
    await c.end()
  }
}
const text = out.join('\n')
if (process.argv[2]) fs.writeFileSync(process.argv[2], text)
console.log(text)
