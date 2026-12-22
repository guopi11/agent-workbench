---
title: 数据库总览（模型分组、约定、迁移）
type: overview
summary: 50 个 Prisma 模型的分组与关系、命名与类型约定、索引与幂等键、两个迁移的内容、怎么出新迁移
files:
  - prisma/schema.prisma
  - prisma.config.ts
tables: []
env: [DATABASE_URL]
keywords: [数据库, Prisma, schema, 模型, 迁移, migration, migrate, PostgreSQL, 索引, 软删除, 外键, 时间列, BigInt, Decimal, langgraph, db:migrate, db:deploy, 新增表]
related: [data/seed-data.md, data/tables-users-and-orgs.md, data/tables-ad-reports-and-materials.md, data/tables-dramas.md, data/tables-copilot-conversations.md, platform/prisma-client.md]
owner: 集成
updated: 2026-12-22
---

# 数据库总览

PostgreSQL 17 + Prisma 7。原项目是 MySQL（RuoYi），报表在数仓；这里把报表简化成两张事实表，字段语义与原表对齐。运行时怎么连见 [Prisma 客户端](../platform/prisma-client.md)，种子见 [种子数据](seed-data.md)。

## 模型分组（共 50 个）
| 分组 | 模型 | 说明文档 |
|---|---|---|
| 用户与组织 | `OptimizerGroup`、`User` | [用户与组织](tables-users-and-orgs.md) |
| 投放报表与知识库 | `AdDailyReport`、`Material`、`MaterialDailyReport`、`KnowledgeDoc` | [投放日报与素材](tables-ad-reports-and-materials.md) |
| 剧目 | `Drama`、`DramaEpisode`、`HighlightPoint` | [剧目](tables-dramas.md) |
| 数据分析助手 | `AiConversation`、`AiMessage`、`AiFeedback`、`AiTrackEvent`、`AiRunAudit` | [会话与审计](tables-copilot-conversations.md) |
| 二创工作台 | `RecreateProject`、`CanvasChange`、`PersonalAsset`、`PersonAsset`、`GenerateModel`、`GenerateTask`、`GenerateResult`、`PointsLedger` | 二创文档 |
| 创作助手 | `AssistantSkill`、`AssistantThread`、`AssistantMessage`、`AssistantRun`、`AssistantInteraction` | 二创文档 |
| 媒体 | `MediaFile` | [媒体存储](../platform/media-storage.md) |
| 轻加工 | `ExportTask`、`BgmFile`、`BgmPersonalRecord`、`BgmFavorite`、`FontTemplate`、`FontFavorite`、`SubtitleTask`、`SubtitleItem`、`SeparationTask`、`Language`、`ProductLine` | 轻加工文档 |
| AI 视频 | `AiVideoTask`、`AiVideoTaskItem`、`AiVideoProviderAttempt`、`AiVideoAsset`、`AiVideoVirtualPortrait`、`AiVideoVirtualPortraitUsage` | AI 视频文档 |
| 前贴库 | `MaterialPreroll`、`PatchTag`、`MaterialPrerollTag`、`MaterialPrerollAiVideoGroup`、`MaterialPrerollAiVideo` | 前贴库文档 |

另有 LangGraph 的检查点表，在**独立的 `langgraph` schema** 里，不在 Prisma 模型中，由创作助手首次使用时 `CREATE SCHEMA IF NOT EXISTS langgraph` 并 `setup()` 建出，不放在 `public` 是为了避免与 Prisma 迁移冲突。

### 关系的骨架
```
OptimizerGroup 1─* User
User ─┬─* AdDailyReport *─1 Drama ─┬─* Material ─* MaterialDailyReport
      ├─* AiConversation ─* AiMessage ─* AiFeedback          ├─* DramaEpisode
      ├─* RecreateProject ─┬─* CanvasChange                  ├─* HighlightPoint
      │                    ├─* GenerateTask ─* GenerateResult└─* MaterialPreroll …
      │                    └─* AssistantThread ─* AssistantMessage / AssistantRun ─* AssistantInteraction
      ├─* PersonalAsset / PointsLedger / MediaFile / ExportTask / BgmPersonalRecord / AiVideoTask / …
MediaFile ─* DramaEpisode / Material / ExportTask / BgmFile / AiVideoAsset / MaterialPreroll / MaterialPrerollAiVideo
ExportTask ─* Material（确认入库后产出的素材）
```
`User` 和 `Drama` 是两个枢纽，几乎所有功能表都连着其中一个。

## 命名与类型约定
- 表名就是模型名（大驼峰，没有 `@@map`），列名是小驼峰。**裸 SQL 里表名和列名都要加双引号**：`"AdDailyReport"`、`"statDate"`，否则 PostgreSQL 会折成小写找不到。
- ID：多数是 `Int @default(autoincrement())`；体量大的事实表和流水用 `BigInt`（`AdDailyReport`、`MaterialDailyReport`、`CanvasChange`、`PointsLedger`、`AiTrackEvent`、`AiRunAudit`）；创作助手、生成任务、`MediaFile` 用 `uuid` 字符串。**`BigInt` 不能直接 `JSON.stringify`**，裸 SQL 聚合列要 `::float8` / `::int`，要返回 ID 时转成字符串。
- 金额：`Decimal(14, 2)`（花费、收入）。
- 日期：报表日期 `@db.Date`（种子写 UTC 0 点）；其他时间 Prisma 的 `DateTime` 对应 `TIMESTAMP(3)`，**不带时区**。因此：`createdAt` 由 Prisma 写入，裸 SQL 里比较或写入时间一律由应用传参，**不用数据库 `now()`**（数据库时区不是 UTC 时会差 8 小时）。
- 数组与 JSON：`User.permissions`、`KnowledgeDoc.keywords`、`Material.productLines` 等用 PostgreSQL 数组；会话里的工具轨迹、卡片、画布、请求快照用 `Json`。
- 软删除：用 `deletedAt` 的有 `AiConversation`、`Material`（取消入库）、`BgmPersonalRecord`、`FontTemplate`、前贴库相关表；**所有读取处都要自己加 `deletedAt: null`**，没有全局过滤。
- 外键删除行为：只在明确的父子关系上设了 `onDelete: Cascade`（如 `AiMessage`、`AiFeedback`、`DramaEpisode`、`CanvasChange`、`Assistant*`、`GenerateResult`），指向 `MediaFile` 的可选外键是 `SetNull`，其余用默认。**部分「用户 ID」列是普通整数，没有外键**：`AiTrackEvent.userId`、`AiRunAudit.userId` / `conversationId`、`Material.createdById`、`SubtitleTask.creatorId`、`SeparationTask.creatorId`、`ExportTask.confirmedById`。
- 约定的特殊值：`User.id = 1` 必须是管理员。字体模板的 `createById = 1`、BGM 的系统记录都靠它表示「系统」。种子按 `TRUNCATE … RESTART IDENTITY` 重置自增，并且第一个创建的就是 `admin`，所以成立；手工往一个有数据的库里补账号不会破坏它，但**在空库里先建别的账号再建管理员会**。

## 索引与幂等键
设计原则：按查询路径建复合索引，用唯一约束做幂等。本范围内的例子：

| 表 | 索引 / 约束 | 用途 |
|---|---|---|
| `AdDailyReport` | `(statDate)`、`(dramaId, statDate)`、`(optimizerId, statDate)` | 报表按日期范围、按剧、按优化师过滤。**没有「日期 × 剧 × 优化师 × 渠道 × 国家」的唯一约束**，重复插入不会报错，只会让合计翻倍 |
| `MaterialDailyReport` | `(materialId, statDate)` | 同上，也没有唯一约束 |
| `AiConversation` | `(userId, updatedAt)` | 会话列表 |
| `AiMessage` | `(conversationId, id)` | 取历史 |
| `AiFeedback` | 唯一 `(messageId, userId, cardId)` | 每人每条消息每张卡片一票；`cardId` 用空串而不是 `NULL`，因为 PostgreSQL 的唯一约束把多个 `NULL` 当作不相等 |
| `AiTrackEvent` | `(event, createdAt)` | 埋点统计 |
| `AiRunAudit` | 唯一 `runId` | 每次运行一条 |
| `User` | 唯一 `username`、唯一 `optimizerCode` | 登录、画像 |
| `Drama` | 唯一 `code` | 业务编码 |
| `Material` | 唯一 `code`；`(dramaId, source)`、`(exportTaskId)`、`(name)` | 后三个服务确认入库查重 |

其他功能的幂等键（`ExportTask(createById, clientRequestId)`、`AiVideoTask(userId, capabilityType, requestId)` 等）见各自文档。

## 迁移
目录 `prisma/migrations/`，`migration_lock.toml` 锁定 `provider = "postgresql"`。

| 迁移 | 内容 |
|---|---|
| `20261201000000_init` | 26 张表：组织与用户、投放报表、高光点、知识库、数据分析助手 5 张、二创项目与画布、资产、生成与积分、创作助手 5 张 |
| `20261222000000_lightedit_aivideo_foundation` | 一期地基：`Drama` 加 `hookEpisode`；`Material` 加 17 列（视频地址、时长宽高、md5、来源 `source` 默认 `seed`、产品线、渠道、标签、导出任务、软删除等）；新建 24 张表（媒体、轻加工、AI 视频、前贴库）。头注释说明它由 `prisma migrate diff`（旧 schema → 新 schema）生成，只新增表和可空 / 带默认值的列，不动已有数据 |

执行：
- 开发：`npm run db:migrate`（`prisma migrate dev`）；已有库补迁移：`npm run db:deploy`（`prisma migrate deploy`）；重新生成客户端：`npm run db:generate`。
- Docker：入口脚本启动时自动 `migrate deploy`。
- `npm run db:push` 绕过迁移直接改库，不要在有迁移记录的库上用。`npm run db:reset` 会清库重建。
- **连接串来源**：Prisma 7 的 `schema.prisma` 里没有 `url`，由 `prisma.config.ts` 提供：读 `DATABASE_URL`，没设置时退回本地默认的 5432 端口。**忘了设环境变量时，迁移会静默打到本机默认库**，在多库开发环境里（`.env.s1` 等）尤其要注意，用 `node scripts/dev-env.mjs <环境> migrate` 它会先载入对应的 env 文件。
- `prisma.config.ts` 里还登记了 `seed: 'tsx prisma/seed.ts'`。

### 怎么出新迁移
1. 改 `prisma/schema.prisma`。**尽量只加表和可空 / 有默认值的列**，这样对已有数据是安全的，也不需要停服。
2. `npm run db:migrate -- --name <说明>`，检查生成的 `migration.sql`；改列类型、加非空列、删列要自己确认数据怎么迁。
3. `npm run db:generate`（`migrate dev` 通常已经生成）；`server/generated` 不进 git，拉代码后每个人都要生成一次。
4. 新增了表：把它加进 `prisma/seed.ts` 的 `reset()` 里的 `TRUNCATE` 清单（清单里写了一个不存在的表会让整个种子失败；漏写则重新 seed 时旧数据留下），需要示例数据的补进种子。
5. 在对应文档的 `tables` 里登记，跑 `node scripts/docs-index.mjs --check`。
6. 不要修改已经应用过的迁移文件，另外新增一个。
7. 在每个开发库和 Docker 里执行一遍，确认 `migrate deploy` 通过。

查看各开发库的迁移状态和关键表行数：`node scripts/dev-db-status.mjs [输出文件]`。

## 与原版的差异
| 原版 | 现在 |
|---|---|
| MySQL，报表在数仓（Doris） | PostgreSQL，两张事实表 `AdDailyReport` / `MaterialDailyReport` |
| MyBatis-Plus + 15 万行 Mapper XML | Prisma + 参数化 SQL |
| 数据域十几个 | `ad` 和 `material` 两个 |

## 测试
- `scripts/verify-db.ts`（不依赖 Redis / Ollama）目前只执行 `20261201000000_init` 的 SQL，再跑种子。种子的 `TRUNCATE` 清单包含第二个迁移里的表，所以**这个脚本在只建了 init 迁移的库上现在会失败**；要用它需要让它执行全部迁移。
- 另一条验证路径：README 里用 PGlite 起临时库的 `verify/run.mjs`。

## 排查
- `relation "XXX" does not exist` → 库里没有应用新迁移：`npm run db:deploy`；看 `_prisma_migrations` 表确认。
- 种子报表不存在 → 同上；种子 `TRUNCATE` 清单里的表在库里缺失时整条语句失败。
- Prisma 报 `The column ... does not exist` 但 schema 里有 → 客户端是旧的，`npm run db:generate` 后重启服务。
- 裸 SQL 报 `column "statdate" does not exist` → 没给列名加双引号。
- JSON 序列化报 `Do not know how to serialize a BigInt` → 查询结果里有 `BigInt` 列，转成字符串或在 SQL 里 `::float8`。
- 迁移后报表数字翻倍 → `AdDailyReport` 没有唯一约束，种子或导入脚本重复写入了；重新 `npm run db:seed`（会清空）。
- 两个人的开发库数据不一样 → 种子的随机序列是固定的，数据应当一致；不一致说明有人手工改过库或用了不同版本的种子，见 [种子数据](seed-data.md)。
