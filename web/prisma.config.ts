// Prisma 7 配置：数据源地址从这里读取（schema.prisma 不再写 url）
import 'dotenv/config'
import { defineConfig } from 'prisma/config'

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx prisma/seed.ts'
  },
  datasource: {
    // prisma generate 不连库，没配环境变量时用本地默认地址
    url: process.env.DATABASE_URL ?? 'postgresql://agent:agent@localhost:5432/agent'
  }
})
