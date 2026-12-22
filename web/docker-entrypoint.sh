#!/bin/sh
set -e

echo "[entrypoint] 执行数据库迁移…"
npx prisma migrate deploy

# 首次启动（或 SEED_ON_START=always）时写入调试数据
if [ "$SEED_ON_START" = "always" ]; then
  echo "[entrypoint] SEED_ON_START=always，重置调试数据…"
  npx tsx prisma/seed.ts
elif [ "$SEED_ON_START" = "if-empty" ]; then
  COUNT=$(node -e "
    const pg = require('pg');
    const c = new pg.Client({ connectionString: process.env.DATABASE_URL });
    c.connect().then(() => c.query('SELECT COUNT(*)::int AS n FROM \"User\"')).then(r => { console.log(r.rows[0].n); return c.end(); }).catch(() => { console.log(0); process.exit(0); });
  ")
  if [ "$COUNT" = "0" ]; then
    echo "[entrypoint] 数据库为空，写入调试数据…"
    npx tsx prisma/seed.ts
  fi
fi

echo "[entrypoint] 启动服务"
exec node .output/server/index.mjs
