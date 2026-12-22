---
title: 轻加工 · 字幕识别与写入文字轨
type: module
summary: 识别字幕的前端逻辑：分批提交与轮询、结果整理、写入文字轨
files:
  - app/utils/light-edit/subtitle-recognition.ts
  - app/utils/light-edit/subtitle-apply.ts
keywords: [字幕, 识别字幕, 字幕识别, subtitle, ASR, 台词, 重新识别, 字幕样式, 字幕拆行, 去重叠, 识别中占位, createSubtitleRecognizer, applySubtitleCues, 西文剧]
related: [lightedit/editor-overview.md, lightedit/editor-store.md, lightedit/editor-text-render.md, lightedit/editor-api-client.md, lightedit/ui-panels.md, lightedit/subtitle-recognition.md]
owner: S2
updated: 2026-12-22
---

# 轻加工 · 字幕识别与写入文字轨

## 职责与边界
- 两个纯函数模块，**不读写编辑器状态**：`subtitle-recognition.ts` 管「向后端要识别结果」和「结果整理」，`subtitle-apply.ts` 管「把整理后的台词变成文字片段并合并进文字轨」。
- 编排在 `LightEditor.recognizeSubtitles`：取目标片段 → 调识别器 → `applySubtitleCues` → `store.setTextClips(…, '识别字幕')`（一步撤销）→ 提示。接口 `POST /api/subtitle/task/submit` 和 `GET /api/subtitle/task/get` 的服务端行为（mock 台词来自 `MediaFile.meta.transcript`、24 小时缓存、片段「过半才保留」规则 SUB-05）见 [subtitle-recognition.md](subtitle-recognition.md)。前端的 `cutCuesForRange` 是识别后用户又裁剪片段时按同一规则再截一次。
- 识别器只负责异步任务，**不关心台词语种**；语种由后端按 `shortPlayCode` 对应的剧目决定。

## 文件地图
| 文件 | 职责 |
|---|---|
| `subtitle-recognition.ts` | `createSubtitleRecognizer(api)`：切段 → 装批 → 各批并行提交并轮询 → 拼回片段；整理函数 `cutCuesForRange`、`resolveCueOverlaps`、`splitCueByLines`、`countWrappedLines`、`filterCuesByDominantScript`；字幕默认样式 `SUBTITLE_STYLE` / `SUBTITLE_REGION` |
| `subtitle-apply.ts` | `applySubtitleCues`：按片段范围替换旧识别字幕、生成新字幕、分配行号 |

## 核心流程
1. **目标**：选中了视频片段就识别选中的，否则识别全部。每个片段生成 `{ key: String(片段ID), videoUrl, startMs, endMs }`，毫秒是**源视频内**的入点 / 出点。没有视频提示「先把视频素材放到时间线上」。
2. **切段**：单个片段超过 5 分钟（`maxItemMs`）切成多段，key 为 `<ID>~<序号>`。
3. **装批**：每批最多 20 项、总时长 ≤ 5 分钟（`SUBTITLE_LIMITS`）。
4. **提交**：各批**并行**提交，请求 `{ shortPlayCode, bizType: 'recreate', bizId: 项目ID, items }`。响应里带 `items` / `item`（命中 24 小时缓存）的片段直接收下，整批都有结果就不再轮询。
5. **轮询**：每 2 秒查一次，最长 3 分钟；连续 3 次查询失败放弃；`status === 'done'` 停止。超时未出结果的片段记「识别超时，请稍后重试」，查询失败记「查询识别结果失败，请稍后重试」，`done` 了仍缺的记失败。组件卸载时 `abort()` 取消。
6. **拼回片段**：同一片段任一分段失败 → 片段失败（保留原字幕）；全部无台词 → `empty`；否则句子时间换算回相对片段起点。
7. **整理**（`applySubtitleCues`，按片段）：`toSourceCues` 换成源视频内秒数 → `cutCuesForRange` 按片段**现在**的入出点截取（识别期间用户可能裁过；片段内时长**超过一半**才保留并截到边界，恰好一半不保留）→ `resolveCueOverlaps` 去重叠 → `splitCueByLines` 超过 2 行拆成多条。
8. **写入**：先删掉该片段范围内的旧识别字幕（中心点落在 `[片段起点, 片段终点)` 且带 `subtitle` 标记的；手动文字不动），再逐条生成字幕文字，行号用 `findFreeSubtitleRow`（不与手动文字同行），最后 `compactTextRows`。
9. **提示**：成功「已生成 N 条字幕（替换了 M 条旧字幕）」；没有台词「没有识别到台词」；部分失败「N 个片段识别失败，已保留原字幕」。

## 整理规则
| 规则 | 值 |
|---|---|
| 去重叠 | 后一句开始时，前一句提前结束；两句起点相差 < 0.2 秒时，后一句顺延到前一句结束；修剪后短于 0.2 秒的丢弃 |
| 拆行 | 目标 ≤ 2 行；超过时按词（有空格）或按字（中日韩）依次装，装到再多一个就超行时另起一条；时间按各条字数占比分配 |
| 行数估算 | `countWrappedLines` 模拟 `pre-wrap + overflow-wrap: break-word`，宽度由 `LightEditor.countLines` 用 Canvas 量：字幕默认字体 Arial Bold 15px，字幕框宽 = `480 × 9/16 × 80%` = 216px |
| 默认样式 | 字体 `ARIALBD`、字号 15、加粗、白色、居中、黑色描边宽 1；`region = { x: 10, y: 70, w: 80, h: 按字号 }`；带 `subtitle: { text }` 标记 |
| 文字体系过滤 | `filterCuesByDominantScript`：整批拉丁字母数 ≥ 中日韩字符数 × 3 时视为西文剧，去掉句中的中日韩字符，去掉后没有字母的整句丢弃。**目前没有被调用**，见排查 |

字幕生成后就是普通文字片段（`row`、样式、位置都可改），只多一个 `subtitle` 标记；`subtitle.text` 是识别原文，`content !== subtitle.text` 表示用户改过。因为默认字体不在 9 款内置里，导出时一定是烘焙 PNG（本项目里所有文字都烘焙）。

## 约束与坑
- **覆盖会丢手工修改**：重新识别时，该片段范围内**所有**带 `subtitle` 标记的文字都会被删掉重建，包括用户改过文字或样式的。原版在「有字幕被改过」时先弹确认框「重新识别字幕」，这里没有确认，也没有自动识别（换组合 / 导入后自动识别）。
- **`empty` 也会清旧字幕**：识别成功但没有台词（`empty`）时，`cuesBySegId` 里该片段是空数组，`applySubtitleCues` 照样先删掉旧识别字幕。只有 `failed` 的片段不在表里、被保留。
- 视频被删 / 片段被挪动时，字幕按视频轨变化的规则跟随（`dropIfLost: true`），见 [editor-store.md](editor-store.md)。
- 识别进行中，`store.recognizingSegIds` 非空：时间线在文字轨下面画占位条，导出弹窗里「开始导出」禁用并提示「字幕识别还在进行」，`validateBeforeBake` 也会拦。识别中再次点「识别字幕」直接忽略。
- 请求函数由调用方注入，`flat()` 把 reject 转成 `{ data, error }`，所以识别器**不会抛错**；提交失败（参数不合法、服务不可用）返回 `requestFailed = true`，各片段按失败处理。**LightEditor 没有读 `requestFailed`，也没有全局拦截器**（原版靠全局拦截器弹出原因），所以用户只会看到「N 个片段识别失败」，看不到失败原因。
- 字幕样式常量在两处各有一份：`subtitle-recognition.ts` 的 `SUBTITLE_STYLE / SUBTITLE_REGION`（LightEditor 量行宽用）和 `editor-model.ts` 的同名常量（`createSubtitleClip` 用）。目前值相同，改默认样式要同时改两处。

## 与原版的差异
| 点 | 原版 | 这里 |
|---|---|---|
| 提交方式 | 先同步接口，后改异步任务 | 异步任务（同原版现状） |
| 目标范围里有用户改过的字幕 | 弹确认框 | 直接覆盖 |
| 自动识别 | 二创换组合后 / 从候选进入时自动识别 | 没有，只有手动 |
| 失败原因 | 全局拦截器弹出 | 不弹 |
| 西文剧过滤中文 | 在识别结果整理里生效 | 函数保留，未接入 |
| 识别任务 ID 草稿保存 | 保存在草稿里 | 不保存（刷新页面会丢失在途任务，已生成的字幕在草稿里） |
| 请求体 `bizType` | `recreate` / `highlight` | 只有 `recreate` |

## 排查
- 点「识别字幕」提示识别失败但不知道原因 → 看浏览器 Network 里 `/api/subtitle/task/submit` 的响应；前端把错误吞了。
- 识别后英文剧里夹着中文字幕 → `filterCuesByDominantScript` 没有接入；需要在 `LightEditor.recognizeSubtitles` 里按片段分组调用它，再交给 `applySubtitleCues`。
- 手改过的字幕重新识别后消失 → 设计如此（见约束与坑）。撤销（Ctrl+Z）可以找回，字幕写入是一次 `commit`。
- 字幕出现 3 行 → 行数估算用 Canvas 量 Arial Bold；如果机器上没有 Arial，回退字体字宽不同会估算偏差。
- 字幕和台词对不上 → 先看是否裁剪过片段：`cutCuesForRange` 按片段现在的入出点截取；再看识别期间有没有改视频轨（字幕会按锚点重定位）。
- 识别很久没有结果 → 3 分钟后超时，片段记失败；后端 mock 会按 `MediaFile.meta.transcript` 在几秒内返回，没有 transcript 的素材按 2.5 秒一句生成占位句，无音轨的素材返回 `empty`。
- 导出弹窗里「开始导出」是灰的 → `recognizingSegIds` 非空；`recognizeSubtitles` 的 `finally` 会清空它，一直不清说明请求既没有返回也没有被中止（轮询有 3 分钟上限，正常不会卡住）。
