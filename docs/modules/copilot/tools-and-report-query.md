---
title: 数据分析助手 · 工具集与报表查询
type: module
summary: 12 个 LangChain 工具的用途、参数与坑；报表取数底座 runReportQuery（白名单维度指标、参数化 SQL、数据权限）
files:
  - server/agent/copilot/tools.ts
  - server/agent/copilot/report-query.ts
tables: [AdDailyReport, MaterialDailyReport, Material, Drama, HighlightPoint, KnowledgeDoc, User, OptimizerGroup]
keywords: [工具, tool, queryReportData, getSummary, getTrend, compareByPeriod, compareByDimensions, lookupDictionary, listDimensionValues, diagnoseByRules, predictDramaPerformance, analyzeMaterialReference, referenceSameIpHighlights, searchKnowledgeBase, 报表查询, runReportQuery, 数据权限, 归因, 诊断, 关停, 加量, 新剧预测, 知识库, 白名单, 参数化, Capability]
related: [copilot/chat-runtime.md, copilot/preview-and-export.md, data/tables-ad-reports-and-materials.md, data/tables-dramas.md]
owner: 集成
updated: 2026-12-22
---

# 数据分析助手 · 工具集与报表查询

## 职责与边界
- `report-query.ts`：所有取数类工具和预览接口共用的底座。输入「查询规格」，输出列、行、合计和实际生效的规格。对应原版 `AiDataQueryService` + `CampaignAiReportMapper.xml`。
- `tools.ts`：把底座和几个专用查询包成 12 个 LangChain 工具，交给模型调用。对应原版 `ai/capability/impl/*Capability`。
- 不做：模型编排与预算（见 [对话运行与编排](chat-runtime.md)）、数据卡片与令牌的签发（见 [预览与导出](preview-and-export.md)，工具通过 `emitCard` 调用它）。

## 文件地图
| 文件 | 职责 |
|---|---|
| `server/agent/copilot/report-query.ts` | `reportSpecSchema`、`reportFilterSchema`、`normalizeSpec`、`runReportQuery`、`metricName`、维度与指标的 SQL 映射 |
| `server/agent/copilot/tools.ts` | 12 个工具、`copilotTools` 数组、`TOOL_LABELS`（前端步骤文案「正在查询报表…」用的中文名） |

## 报表取数底座
### 查询规格 `ReportSpec`
| 字段 | 说明 |
|---|---|
| `domain` | `ad`（广告日报 `AdDailyReport`）或 `material`（素材日报 `MaterialDailyReport`），默认 `ad` |
| `dimensions` | 分组维度，空表示只要合计。`ad`：`drama`、`optimizer`、`optimizerGroup`、`channel`、`country`、`date`、`genre`、`language`、`productLine`；`material`：`material`、`drama`、`designer`、`date` |
| `metrics` | `spend`、`revenue`、`roi`、`impressions`、`clicks`、`ctr`、`installs`、`cpi`、`payUsers`，默认 `spend, revenue, roi`。`material` 域没有 `payUsers`，会被静默去掉 |
| `dateFrom` / `dateTo` | `YYYY-MM-DD`，含两端；写反了自动对调，格式不对抛「日期格式必须是 YYYY-MM-DD」 |
| `filters` | `dramaCodes`、`optimizerCodes`、`groupNames`、`channels`（`tt/fb/gg/snap`）、`countries`、`genres`、`languages`、`materialCodes` |
| `sortBy` / `sortOrder` | 默认按 `spend` 降序，`NULLS LAST`；维度含 `date` 且没指定排序时按日期升序 |
| `topN` | 1~5000，默认 20 |

### 安全
- 维度和指标是白名单：先在映射表里找，找不到抛「不支持的维度：xxx；ad 域可选 …」，**不拼接任何用户输入**。
- 所有过滤值都是参数化绑定（`= ANY($n::text[])`），日期是 `$n::date`，`topN` 也是参数。`scripts/verify-db.ts` 里有两个用例：`'drama; DROP TABLE "User"'` 作为维度被拒绝；`860282' OR '1'='1` 作为编码返回 0 行。
- 数据权限：**只对 `ad` 域生效**。`role === 'optimizer'` 的用户：有分组就加 `u."groupId" = <本人分组>`，没分组就限制到 `optimizerId = 本人`。观察者、管理员、设计师不限制。`material` 域没有任何数据权限过滤（素材日报按素材统计，不是按优化师）。
- 在 `material` 域里传 `optimizerCodes`、`groupNames`、`channels`、`countries` 会被**静默忽略**（不报错也不生效），模型误用时会得到未过滤的结果。

### 执行
1. `normalizeSpec`：zod 解析 + 日期与维度校验。
2. 拼 `FROM`（`ad`：`AdDailyReport` 连 `Drama`、`User`、`OptimizerGroup`；`material`：`MaterialDailyReport` 连 `Material`、`Drama`、`User`）、`WHERE`、`GROUP BY`、`ORDER BY`、`LIMIT`，用 `COUNT(*) OVER()` 得到分组后的总行数 `total`。
3. 再跑一条**不分组、不限行数**的汇总 SQL，得到 `summary`（全量合计，所有指标）。模型被要求「合计以 `summary` 为准，不要把前 N 行相加」，就是因为 `rows` 被 `topN` 截断了。
4. 数值保留 4 位小数；分母为 0 的比率（`roi`、`ctr`、`cpi`）返回 `null`。
5. 返回 `{ columns, rows, total, summary, effectiveSpec }`。`effectiveSpec` 是校验后的规格，数据卡片拿它签发预览令牌，重放时重新查询（所以预览数据是**实时**的，且再次受数据权限约束）。

指标口径：ROI = 收入 ÷ 消耗；CTR = 点击 ÷ 展示；CPI = 消耗 ÷ 安装。

## 工具一览
| 工具 | 什么时候用 | 数据来源 | 数据卡片 |
|---|---|---|---|
| `queryReportData` | 排行、明细：「昨天消耗前 20 的短剧」「美国 TikTok 各剧表现」「素材消耗排行」 | `runReportQuery` | 有（可重放） |
| `getSummary` | 总消耗、整体 ROI | `runReportQuery`，固定 `ad` 域、无维度 | 无 |
| `getTrend` | 按天走势，可再按渠道或国家拆 | `runReportQuery`，维度 `date` + 可选拆分，`topN` 500 | 有（可重放） |
| `compareByPeriod` | 两个时段对比并归因：「为什么下滑」 | 两次 `runReportQuery`（各 `topN` 200） | 有（加工结果，不可重放） |
| `compareByDimensions` | 同一批优化师或短剧在国家 / 渠道 / 语言上的对比 | 每个维度一次 `runReportQuery`（`topN` 60） | 每个维度一张（可重放） |
| `lookupDictionary` | 名称解析成编码（剧、优化师、分组、渠道） | `Drama`、`User`、`OptimizerGroup`，渠道是常量 | 无 |
| `listDimensionValues` | 列出优化师、分组、题材、语言、产品线有哪些值 | 同上，题材 / 语言 / 产品线按 `Drama` 分组计数 | 无 |
| `diagnoseByRules` | 判断该「关停 / 缩量 / 加量 / 维稳」 | `runReportQuery`，`topN` 100 | 有（加工结果） |
| `predictDramaPerformance` | 新剧上线前预测 | `Drama` + `AdDailyReport` | 无 |
| `analyzeMaterialReference` | 本剧或同题材爆款素材的 AI 内容分析 | `Material.aiAnalysis` + `MaterialDailyReport` | 无 |
| `referenceSameIpHighlights` | 同 IP 其他版本的高光剪辑点 | `HighlightPoint` | 无 |
| `searchKnowledgeBase` | 创编报错码、权限申请、制度 | `KnowledgeDoc` | 无 |

通用约定：
- 取数工具都带一个 `title` 参数，作为数据卡片标题。工具返回给模型的是 `rowCount`、`summary`、列名、**前 15 行**、`rowsNote`、`effectiveQuery`；完整数据在卡片里。
- 没有行就不发卡片。`queryReportData` 在没有行且 `summary.spend` 也没有时，返回「该条件下没有数据。请确认时间范围、编码或名称是否正确（可先用 lookupDictionary 解析名称）」。
- 「加工结果」卡片（`compareByPeriod`、`diagnoseByRules`）把全部行（最多 5000）直接存进令牌，**不能重放查询**，所以历史会话里点开会提示不支持重新预览。
- 参数不合法（枚举写错、缺字段）时 LangChain 在调用前就用 zod 报错，由图的 `tools` 节点转成 `{ error }` 回给模型，让它改参数重试。

### 各工具的细节与坑
**`compareByPeriod`**
- 先按 `attributeBy`（`drama` / `optimizer` / `channel` / `country`）分别查本期和上期，再合并成「贡献」列表：`spendDelta`、`shareOfChange`（该对象变化占总消耗变化的百分比，1 位小数）、`isNew`（上期没有）。**上期有、本期没有的对象（停投）也会计入**，这是归因里很关键的一类。
- 按 `|spendDelta|` 降序；给模型前 10 个，卡片里是全部。
- `shareOfChange` 在有的对象涨、有的对象跌时会出现超过 100% 或负数；总变化为 0 时为 `null`。
- 每期只取前 200 个分组。分组多于 200 时，超出部分既算不进贡献，也可能被误判成「新增」或「停投」。
- 对象名取第二列（如短剧名），没有名称列时用编码。

**`diagnoseByRules`**
- 阈值写死在代码里：`minSpend 300`、`stopRoi 0.5`、`shrinkRoi 0.85`、`scaleRoi 1.3`、`minCtr 0.01`，与知识库文档「关停与加量的规则口径」一致（那篇文档在种子数据里，改阈值要两处同步）。
- **阈值不开放给模型**。实测本地模型会自己编阈值（如关停线 1.5），导致全部判为关停。
- 判定顺序：花费 ≥ 300 且 ROI < 0.5 → 关停；花费 ≥ 300 且没有付费用户 → 关停；ROI < 0.85 → 缩量；ROI ≥ 1.3 且 CTR ≥ 1% → 加量；否则维稳。花费不足 300 时在依据里补一句「结论置信度低」。ROI 为 `null`（没花钱）按 0 处理，会被判成缩量。
- 新剧上线前 3 天不做关停判断（知识库里的规则）**没有**实现在代码里，由模型读到知识库后自行提醒。

**`predictDramaPerformance`**
- 参照集：同题材、同语言的其他剧，取它们**上线后前 14 天**（`releaseDate` 到 `releaseDate + 13`）的消耗和 ROI。不足 3 部时放宽到同题材所有语言，置信度强制 `LOW`，`method` 里写明已放宽。
- 输出：消耗和 ROI 的 25%~75% 分位区间（最近邻取值，不插值）、回本天数估计 `ceil(14 / ROI 中位数)`、置信度（≥ 6 部 `HIGH`，≥ 3 部 `MEDIUM`，否则 `LOW`）、最多 8 个参照剧。
- 代码注释写的是「已上线超过 14 天的剧」，**SQL 里并没有这个条件**：上线不足 14 天的剧也会参与，用的是它到目前为止的不完整数据，会把区间拉低。
- 不做数据权限过滤，用的是全公司的数据。

**`lookupDictionary`**
- 剧：名称、编码、英文名 `ILIKE`；完全同名（或编码一致、英文名一致）排最前并标 `exact`；**恰好有一个完全同名时返回 `useThis`**，提示词要求模型直接使用，不再让用户在多语言版本里选。精确比较用的关键词会去掉两端的《》，但模糊匹配（`LIKE`）用的模式没有去，所以关键词带书名号时整体查不到任何行；提示词要求模型传「用户原话里的名称」，用户写《剧名》时模型照抄就会踩到。
- 优化师：昵称（不区分大小写）或缩写包含关键词；**不按用户的分组过滤**，优化师能搜到别的组的人（查数据时仍受数据权限限制，查不到别的组的数据）。
- 渠道：直接返回 `tt/fb/gg/snap` 四个常量。
- 关键词没有转义 `%`、`_`，用户输入里带这些字符会当通配符。

**`listDimensionValues`**：优化师列表对 `optimizer` 角色限制到本组；分组列表不限制。

**`searchKnowledgeBase`**：把问题按空格和标点切成词（每个 ≥ 2 个字符，最多 6 个），标题或正文 `ILIKE %词%`，或词精确等于 `keywords` 里的某项；按命中词数排序，取前 4 篇，正文截到 1200 字。**中文长句没有空格时只会切成一个长词**，只有这个长词是标题或正文的子串才会命中。没有结果时返回「知识库没有相关内容，请如实告知用户并建议联系对应负责人」。

**`analyzeMaterialReference`**：`mode = self` 取本剧，`similar` 取同题材其他剧（新剧只能用 `similar`，因为没有素材）；`days` 1~90，默认 30；按期间消耗取前 20 条，连同 `aiAnalysis`（冲突、情绪、叙事、开场、BGM）一起返回。AI 分析是种子里预先写好的，不是实时分析。

**`referenceSameIpHighlights`**：`ipName` 为空或剧不存在返回「该剧没有关联 IP 或不存在」；否则取同 IP 其他剧的高光点，按分数取前 15。

## 数据
| 表 | 读 / 写 | 说明 |
|---|---|---|
| `AdDailyReport` | 读 | 报表主表，见 [投放日报与素材](../data/tables-ad-reports-and-materials.md) |
| `MaterialDailyReport`、`Material` | 读 | 素材域；`Material.aiAnalysis` 给素材参考 |
| `Drama`、`User`、`OptimizerGroup` | 读 | 维度、字典、画像 |
| `HighlightPoint` | 读 | 同 IP 高光，见 [剧目](../data/tables-dramas.md) |
| `KnowledgeDoc` | 读 | 知识库 |

所有工具都只读，没有写操作。

## 与原版的差异
| 原 Capability | 现在 | 变化 |
|---|---|---|
| QueryReportData | `queryReportData` | 数据域从十几个简化为 `ad` 和 `material`，维度与指标走白名单 |
| GetSummary / GetTrend | `getSummary` / `getTrend` | |
| CompareByPeriod | `compareByPeriod` | 保留贡献度排序，也计入停投对象 |
| CompareByDimensions | `compareByDimensions` | |
| LookupDictionary / ListDimensionValues | `lookupDictionary` / `listDimensionValues` | |
| RuleDiagnosis | `diagnoseByRules` | 阈值固定，不让模型传 |
| DramaPredict | `predictDramaPerformance` | 同题材同语言历史剧上线后前 14 天的四分位数 |
| MaterialReference | `analyzeMaterialReference` | AI 分析预先存在 `Material.aiAnalysis` |
| SameIpHighlightReference | `referenceSameIpHighlights` | |
| WeKnoraKnowledge | `searchKnowledgeBase` | 外部 WeKnora 改为 PostgreSQL 关键词检索 |
| ExportReportData | 未做成工具 | 改为数据卡片上的下载按钮 |
| adcreate/* 7 个创编工具 | 未迁移 | 属于「AI 广告创建」，不在范围内 |

## 测试
`npx tsx scripts/verify-db.ts`：在不依赖 Redis 和 Ollama 的前提下，往全局注入 `prisma`、`createError`、`useRuntimeConfig` 之后直接调用 `runReportQuery`，覆盖观察者 Top5、`summary` 为全量、优化师只看本组、按天升序、种子里埋的 861010 下滑、多条件过滤、素材域、非法维度被拒绝、过滤值参数化。工具层靠 `real-eval.ts`（真实模型）和 `e2e-extra.ts`（归因、知识库）。

## 排查
- 数字和库里对不上 → 先看工具返回的 `effectiveQuery`（日期、过滤条件、维度）是否是模型想要的；卡片和模型看到的是同一个规格。
- 优化师说「看不到别组的数据」→ 预期行为，`applyDataScope` 限制到本组；没有分组的优化师只能看自己。观察者和管理员不受限。
- 提示「不支持的维度：xxx」→ 模型传了不在白名单里的维度（常见：在 `material` 域用 `optimizer`）；看对应域的可选值。
- 素材域排行没有按优化师过滤 → 见上文，`material` 域忽略这些过滤条件。
- `compareByPeriod` 的贡献对不上总变化 → 每期只取前 200 个分组，或对象在两期里的编码不一致；看返回的 `current`、`previous` 的合计。
- 诊断结果全是「关停」→ 检查有没有人把阈值开放给模型；当前代码阈值写死，若出现，多半是数据里 ROI 本来就低。
- 预测结果区间偏低 → 参照集里包含了上线不足 14 天的剧，见上文。
- 知识库搜不到明明存在的文档 → 查询词是没有空格的长句；让模型拆成关键词再搜，或在 `KnowledgeDoc.keywords` 里补词。
- `lookupDictionary` 对一部明明存在的剧返回空 → 关键词带了《》，见上文；去掉书名号再查。
