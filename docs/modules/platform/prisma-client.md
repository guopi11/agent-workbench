---
title: Prisma 客户端与启动初始化
type: module
summary: 用动态 import 延迟加载 Prisma 7 客户端，prisma 代理对象同步可用，插件和中间件保证初始化完成
files:
  - server/utils/prisma.ts
  - server/middleware/00.prisma.ts
  - server/plugins/00.prisma.ts
env: [DATABASE_URL]
keywords: [Prisma, PrismaClient, adapter-pg, 动态 import, import.meta.url, 初始化, prisma generate, 连接池, Proxy, server/generated, Windows]
related: [data/database-overview.md, platform/platform-overview.md]
owner: 集成
updated: 2026-12-22
---

# Prisma 客户端与启动初始化

## 职责与边界
- 提供全服务端自动导入的 `prisma`（同步可用的客户端代理）和 `initPrisma()`。
- schema、迁移、种子见 [数据库总览](../data/database-overview.md)。这篇只讲运行时客户端为什么写成这样。

## 文件地图
| 文件 | 职责 |
|---|---|
| `server/utils/prisma.ts` | `initPrisma()`：动态 import 生成的客户端和 `@prisma/adapter-pg`，建 `PrismaClient`，缓存在 `globalThis`；`prisma`：`Proxy`，转发到真实客户端 |
| `server/plugins/00.prisma.ts` | Nitro 启动时调用 `initPrisma()`，失败只打日志 `[prisma] init failed`，不阻止服务启动 |
| `server/middleware/00.prisma.ts` | 每个请求前 `await initPrisma()` |

## 为什么用动态 import 和 Proxy
Prisma 7 生成的客户端在**模块顶层**用 `import.meta.url` 计算 `__dirname`。Nitro 打包后，静态 import 的模块会先于入口文件给 `import.meta` 赋值执行，拿到的是占位地址 `file:///_entry.js`。在 Windows 上 `fileURLToPath` 会直接抛错，服务起不来；Linux 下不报错，所以只在开发机上出问题。

做法：

1. `initPrisma()` 里用 `import('../generated/prisma/client')`，Rollup 会把它拆成独立 chunk，在服务启动之后才执行，此时 `import.meta` 已经正确。
2. 接口代码里大量同步写 `prisma.user.findMany(...)`，不想每处都 `await` 初始化，所以导出一个 `Proxy`：访问属性时从 `globalThis.__prisma` 取真实客户端，函数属性 `bind` 到它上面。
3. 客户端没初始化就被访问，抛「Prisma 客户端尚未初始化」。为了不让这种情况发生，用两道保险：插件在启动时初始化，中间件在每个请求前再等一次（启动后第一个请求可能早于插件里的异步初始化完成）。文件名前缀 `00.` 让它们排在其他插件和中间件之前。

## 连接
- `new PrismaClient({ adapter: new PrismaPg({ connectionString: runtimeConfig.databaseUrl }) })`，用 `pg` 驱动适配器，连接池参数是默认值，没有另设。
- 连接串来自 `runtimeConfig.databaseUrl`，生产环境用 `NUXT_DATABASE_URL`，见 [平台总览](platform-overview.md)。`PrismaClient` 构造时不连库，**连接错误要等第一次查询才暴露**。
- 种子脚本、`media.ts`（Nitro 之外）不走这个文件：种子自建 `PrismaClient`（`max: 1`），`media.ts` 通过 `setMediaDb()` 注入。
- `nitro.externals` 把 `pg`、`@prisma/client`、`@prisma/adapter-pg` 排除在打包外，运行时从 `node_modules` 加载；生成的客户端在 `server/generated/prisma`，不在这个列表里，由 Nitro 正常处理（Docker 运行镜像里也单独复制了这个目录，种子脚本要用）。
- 创作助手的 LangGraph 检查点（PostgresSaver）自己用 `pg.Client` 连同一个库，不经过这里。

## 原始 SQL
数据分析助手和部分服务用 `$queryRawUnsafe`（名字带 Unsafe 是 Prisma 的命名，不代表拼接用户输入）：值一律走 `$1..$n` 参数，维度和指标走白名单。返回给前端的聚合列要显式 `::float8` / `::int`，因为 Prisma 对 `BigInt` 和 `Decimal` 的 JSON 序列化会出问题（`BigInt` 直接 `JSON.stringify` 会抛错）。

## 排查
- 每个请求都 500，日志里是「Cannot find module '../generated/prisma/client'」或类似 → 没有生成客户端：`npx prisma generate`（`npm install` 的 `postinstall` 会跑；Dockerfile 里 `npm ci --ignore-scripts` 之后单独跑了一次）。因为中间件缓存了失败的 Promise，这个错误会在重启前一直重复。
- Windows 开发机启动即崩溃、栈里有 `fileURLToPath` 和 `_entry.js` → 有人把 Prisma 客户端改成了静态 import；改回动态 import。
- 「Prisma 客户端尚未初始化」→ 在 Nitro 请求之外（脚本、种子）用了 `prisma` 代理；脚本里自己建 `PrismaClient`，或像 `media.ts` 那样提供注入口。
- 能起来但所有查询报连接被拒绝 → 容器里只设了 `DATABASE_URL`，没设 `NUXT_DATABASE_URL`，应用连的是构建时的 `localhost`。
- 修改 `schema.prisma` 后类型不对 → 没重新 `prisma generate`；`server/generated` 在 `.gitignore` 里，拉代码后也要生成一次。
