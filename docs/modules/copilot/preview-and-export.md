---
title: 数据分析助手 · 数据卡片、预览令牌与 CSV 导出
type: module
summary: 数据卡片的结构与行数上限、30 分钟预览令牌（绑定用户）、可重放与不可重放两类卡片、CSV 导出与公式注入防护
files:
  - server/agent/copilot/preview.ts
tables: []
keywords: [数据卡片, dataCard, 预览令牌, previewToken, 预览, 导出, CSV, BOM, 公式注入, 410, PREVIEW_TOKEN_EXPIRED, cardId, 快照, 重放, AiPreviewController]
related: [copilot/tools-and-report-query.md, copilot/copilot-api.md, copilot/copilot-page.md]
owner: 集成
updated: 2026-12-22
---

# 数据分析助手 · 数据卡片、预览令牌与 CSV 导出

## 职责与边界
- 把工具查到的结果变成**数据卡片**（对话里展示的小表格），并签发一个**预览令牌**；用户点「查看全部」时凭令牌取完整数据，点「下载」时导出 CSV。
- 前端不持有原始查询参数，只有令牌。这样用户改不了查询条件，也不能借令牌越权。
- 不做：查询本身（`runReportQuery`，见 [工具与报表查询](tools-and-report-query.md)）、HTTP 层（见 [接口组](copilot-api.md)）。

## 行数上限
| 位置 | 上限 | 说明 |
|---|---|---|
| 模型看到的 | 15 行 + `summary` | 在工具层，不在本文件 |
| 卡片内联（SSE 和落库） | 50 行（`DATA_CARD_MAX_ROWS`） | 超出时 `truncated = true`，`truncatedHint`：「共 N 行，对话内只展示前 50 行，点开卡片查看全部或下载」 |
| 前端对话里显示 | 10 行 | 前端自己的 `INLINE` 常量 |
| 预览与导出 | 5000 行（`PREVIEW_MAX_ROWS`） | 超出时 `truncated = true` |

## 数据卡片 `AiDataCard`
`cardId`、`title`、`domain`、`total`（分组后总行数）、`previewToken`、`exportable`（目前恒为 `true`）、`columns`、`rows`（内联行）、`inlinedRows`、`truncated`、`truncatedHint`。

- `cardId` = `sha1(步骤号|数据域|标题)` 的前 16 位十六进制。表格级赞踩靠它在 `AiFeedback.cardId` 里对应到卡片。
- **落库时去掉 `previewToken`**（令牌 30 分钟就过期了，存了没用），所以历史里的卡片没有令牌，要走 `by-message` 重新签发。

## 预览令牌
- 内容：`{ userId, spec, title, snapshot }`，存 `agent:copilot:preview:<令牌>`，30 分钟过期（`EX 1800`）；令牌是 24 个随机字节的 base64url。
- 读取时必须是签发给同一个用户的，否则 403「无权访问该数据」；过期或不存在返回 **410**，`statusMessage` 是 `PREVIEW_TOKEN_EXPIRED`，`data.code` 是 `4101`（前端据此提示「预览已过期，请重新提问」）。

### 两类卡片
| | 可重放（普通取数） | 快照（加工结果） |
|---|---|---|
| 来源 | `queryReportData`、`getTrend`、`compareByDimensions` | `compareByPeriod`、`diagnoseByRules` |
| 令牌里存 | 校验后的查询规格 `spec` | 全部行和列（最多 5000 行），`spec` 为 `null` |
| 预览时 | 用 `topN: 5000` **重新查询**，按当前用户的数据权限过滤，数据是实时的 | 直接返回保存的行 |
| 历史重新预览 | 可以：`by-message` 用落库的 `querySpecs` 重新签发 | 不可以：返回 422「该卡片为加工结果，历史会话中不支持重新预览」 |

重放意味着**预览看到的数据可能与当时对话里的略有出入**（报表数据有更新，或者上一步查到的是当天的不完整数据）。快照类卡片则永远是当时的结果。

## CSV 导出 `toCsv`
- UTF-8 带 BOM（`\uFEFF`），Excel 直接打开不乱码；表头是列的中文名，行按列的 `key` 取值；`null` 输出为空。
- 转义：含逗号、双引号、换行的字段加引号，内部双引号翻倍。
- **防公式注入**：以 `=`、`+`、`-`、`@` 开头且不是数字的文本，前面加一个单引号。纯数字（包括负数）不加。目前不处理以 Tab 或回车开头的字段。
- 文件名由接口层生成：标题里的 `\ / : * ? " < > |` 换成 `_`，最多 60 个字符，没有标题用 `data`；用 `Content-Disposition: attachment; filename*=UTF-8''<编码后的名字>.csv`。

## 与原版的差异
- 原版 `AiPreviewController` 的预览令牌保留；**异步导出中心（`/preview/export`）没有迁移**，只做同步 CSV 下载，所以 5000 行以上的数据不能完整导出。
- 新增快照类卡片，对应原版里「对比、诊断」这类加工后的结果。
- 令牌从原版的服务端缓存改为 Redis，绑定用户。

## 测试
`scripts/smoke-test.ts`：预览完整数据、导出 CSV、**他人不能使用预览令牌**（用另一个账号请求同一个令牌得到 403）。`scripts/e2e-extra.ts`：归因卡片是快照，可预览；历史卡片重新签发返回 200 或 422。

## 排查
- 点「查看全部」提示「预览已过期，请重新提问」→ 令牌 30 分钟有效，刷新后从历史会话里点；`TTL agent:copilot:preview:<令牌>` 可确认。
- 预览返回 403「无权访问该数据」→ 令牌是别的用户签发的，或同一浏览器切换了账号后点了旧卡片。
- 历史里的对比 / 诊断卡片打不开 → 预期行为（422），要看数据请重新提问。
- 预览里的数字与对话里卡片不一致 → 可重放卡片是实时重新查询的；对照 `querySpecs` 里的日期范围和过滤条件。
- 下载的 CSV 在 Excel 里中文乱码 → 文件缺 BOM：确认没有被中间层改写成无 BOM 的 UTF-8。
- 某个单元格前面多了一个单引号 → 防公式注入，原值以 `=`、`+`、`-`、`@` 开头。
- Redis 里令牌很多 → 每张卡片一个，30 分钟自动过期，无需清理。
