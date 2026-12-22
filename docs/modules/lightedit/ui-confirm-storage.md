---
title: 轻加工 · 确认入库界面
type: component
summary: 导出任务列表与确认入库弹窗：状态页签、自动刷新、命名校验、退回重做、取消入库
files:
  - app/components/recreate/confirm-storage/
  - app/utils/light-edit/material-tag.ts
keywords: [确认入库, 入库, 导出任务, ConfirmStorage, ConfirmDialog, 素材名称, ztec, 细分标签, aiyp, aiqt, AI原片, AI前贴, 产品线, 退回重做, 取消入库, 撤回入库, 批量下载, 渲染进度, 轮询, 待确认, 已入库, 已退回, material-tag]
related: [lightedit/editor-overview.md, lightedit/editor-api-client.md, lightedit/editor-export.md, lightedit/export-api.md, lightedit/export-tasks.md, lightedit/render-worker.md, lightedit/dictionaries.md]
owner: S2
updated: 2026-12-22
---

# 轻加工 · 确认入库界面

## 作用
导出提交后，渲染在后台进行；用户在这里看进度、预览成片、给素材命名并入库，或退回重做、取消入库。现在只出现在一个地方：工作台 `app/pages/recreate/index.vue` 的「确认入库」页签（[页签壳](../recreate/project-page-shell.md)），**不传 `projectId`**，显示本人 + 同设计组的全部任务。组件仍保留可选的 `projectId` prop（传了只看该项目的任务），当前页面没有使用。

## 组件清单
| 组件 | 职责 | props / emits |
|---|---|---|
| `ConfirmStorage.vue` | 筛选、状态页签、表格、分页、批量下载、自动刷新；拥有 `ConfirmDialog` | props `projectId?`；emit `returned(ExportReturnResp)`；`defineExpose({ reload })`（页签切回来时外层调用） |
| `ConfirmDialog.vue` | 详情弹窗：预览、名称 / 标签 / 产品线 / 语言表单、确认 / 退回 / 取消入库 | props `show taskId productLines languages`；emit `update:show`、`changed`、`returned` |
| `utils/light-edit/material-tag.ts` | 素材名称与细分标签的正则联动 | 纯函数 |

## 状态与数据流
- 状态值 `exportStatus`（`shared` 的 `EXPORT_STATUS`）：0 待导出、1 导出中、2 待确认、3 导出失败、4 已入库、5 已退回。状态机和 CAS 在后端（[export-tasks.md](export-tasks.md)），这里只展示。接口的校验与错误文案见 [export-api.md](export-api.md)。
- 列表页签（`EXPORT_TABS`）：全部（不传状态）、处理中（0/1/3/5，传 `exportStatuses`）、待确认（2）、已入库（4）。
- 请求：`leApi.exportPage({ pageNum, pageSize, exportStatuses?, shortPlayName?, createBy?, startDate?, endDate?, recreateProjectId? })`。日期按 `yyyy-MM-dd` 且**固定 +8 小时**（`ymd` 把毫秒时间戳加 8 小时再取 ISO 日期），因为后端按北京时间。
- 后端行为：不传日期、也不传 `recreateProjectId` 时默认近 7 天；传了 `recreateProjectId` 则不限日期。本组件的日期默认是空，所以不传项目时看到近 7 天，传项目时看到该项目的全部历史任务。
- **自动刷新**：每 3 秒 `setInterval`，只有当前页存在状态 0 / 1 的任务、且组件可见（`rootEl.offsetParent !== null`，页签被 `v-show` 隐藏时跳过）时才静默刷新（`load(true)`，失败不提示）。切回页签时外层调 `reload()` 立即刷新一次。卸载时清除定时器。
- **产品线 / 语言字典**：挂载时分别请求（一个失败不影响另一个）；打开弹窗时对仍为空的再试一次并提示失败原因（`ensureDicts`）。
- 勾选：只有状态 2 的行可勾选；每次刷新后把已不在当前页、或不再是 2 的勾选项移除。「批量下载」调用 `POST /api/recreate/export/batch-download-urls`（不经 `leApi`），逐个创建 `<a download>` 点击，间隔 400ms 以避开浏览器的多文件下载拦截。
- 页签壳在「退回重做」后接 `returned`：切到任务关联的项目（`r.recreateProjectId`），把 `request` 交给 LightEditor（`editorBoot.restore`，整体重挂载）并切到轻加工；任务没有关联项目时提示并不跳转。原先的 `sessionStorage['lightedit-return-<项目ID>']` 中转已取消（列表和项目现在在同一个页面里）。

## 列表列
预览（封面，点击打开弹窗）、任务（标题 + `taskNo`）、片段数、状态（标签 + 渲染中时的进度条与阶段文案 `RENDER_STAGE_TEXT` + 失败时的错误前 40 字）、素材名称、产品线、创建人、提交时间、操作（待确认「确认入库」，其余「查看」）。

## 确认入库弹窗
**加载**（弹窗显示或 `taskId` 变化时）：`GET /api/recreate/export/detail/:id`。
- 名称：已入库则取已入库名称，否则 `toRecreatePrefillName(detail.defaultMaterialName)`。默认名由后端生成：`{剧编码}_{语言}_FB_{设计师}_{MMdd}_srsf-own_ec-{序号}-ztec`，序号 = 同前缀已有名称数 + 1，**含已取消入库但保留的名称，所以会跳号**。
- 标签：只有已入库且是 `aiyp` / `aiqt` 才回显，**待确认状态每次打开都是空**，必须重新选。
- 产品线：已入库回显，否则默认 `['shortmax']`；下拉只列 `confirmSelectable` 的（DramaRush 不可选）。
- 语言：回显详情里的 `languageCode`；可清空，占位「默认取剧目语言」。

**名称与细分标签联动**（`material-tag.ts`）：
| 函数 | 规则 |
|---|---|
| `toRecreatePrefillName` | 后端预填名可能沿用高光剪辑的结尾（`yp-3-auto` 等）。`_(ec\|yp\|hj\|tp)-序号[-(aiyp\|aiqt\|hj\|qt\|js)]-(auto\|ztec)` 结尾统一成 `_ec-序号-ztec`，序号沿用；不符合结构的原样返回 |
| `applyMaterialTagToName` | 选标签时，只认约定结尾 `_ec-序号[-(aiyp\|aiqt)]-ztec`，改写成 `_ec-序号-<标签>-ztec`（替换，不累加）；**结尾被用户改过则不动名称**，此时标签选中了但名称里没有标签代码 |

**校验**（点「确认入库」，顺序如下，错误用 `message.warning`）：
| 顺序 | 条件 | 文案（`CONFIRM_MESSAGES`） |
|---|---|---|
| 1 | 名称去空格后为空 | 确认入库时素材名称不能为空 |
| 2 | 名称不含 `ztec`（忽略大小写） | 二创素材名称必须包含 ztec 标记，请修改后重试 |
| 3 | 未选细分标签 | 请选择细分标签 |
| 4 | 产品线为空 | 确认入库时产品线不能为空 |

后端会再校验一遍，并校验**全局唯一**（排除本任务，查 `Material.name` 与 `ExportTask.materialName`）、`dramacove→dramadrop` 等规则；前端只做提前提示。语言**不是必填**（原版在名称含语言段时必填并联动改名），这里只作为可选字段随请求提交。

**提交**：`{ exportTaskId, actionType: 1, materialName（去首尾空格）, productLines, materialTag, languageCode? }`；成功「已确认入库」，`changed` + 关闭弹窗。失败只 `message.error(原因)`，**不重新加载详情**，用户已填的名称、标签、产品线保留（名称被占用时让用户自己改序号；早期版本失败后会重置表单，已改）。

**退回重做**（按钮仅 `detail.canReturn`，即状态 2 且任务所属项目是本人的）：确认框「退回后这个任务不能再入库，并回到轻加工，按这次提交的时间线继续修改，再重新导出」→ `actionType: 2` → 后端把任务置为 5 已退回，返回含 `editorState` 的完整请求 → 弹窗 `changed` + 关闭 + `returned`。

**取消入库**（按钮仅 `detail.canCancelConfirm`，即状态 4 且入库人是本人）：确认框说明「素材下线（软删除），任务回到待确认，素材名称仍被占用，再次入库可以沿用」→ `POST /api/recreate/export/cancel-confirm/:id` → 提示「已取消入库」，`changed`，弹窗**不关闭**并重新加载详情（此时回到待确认，可以重新入库）。

其他细节：弹窗不可点遮罩关闭；非待确认状态表单整体禁用；渲染完成时 `resultMeta.warnings`（例如转场降级）只显示条数「渲染提示 N 条」，不展示内容；左侧 `<video controls>` 用 `resultVideoUrl`，封面作 `poster`。

## 与原版的差异
| 点 | 原版 | 这里 |
|---|---|---|
| 列表形式 | 卡片列表 | 表格（`NDataTable`）+ 勾选 |
| 筛选 | 短剧名称、短剧 ID、创建人、日期（默认近 7 天） | 短剧名称、创建人、日期（默认空）；没有短剧 ID |
| 自动刷新 | 页签可见且有 0/1 状态时每 10 秒 | 页签可见且有 0/1 状态时每 3 秒 |
| 项目过滤 | 二创列表不按项目过滤 | 页签壳不传 `projectId`，不按项目过滤（组件支持传入） |
| 语言 | 名称含语言段时必填，选中后改写名称第 2 段 | 可选，不联动名称 |
| 产品线联动 | 产品线变化时改写名称里的产品线 token | 不联动 |
| 退回重做 | 先查项目 `editable`，无权限时按钮置灰并提示 | 用详情里的 `canReturn` 决定是否显示按钮 |
| 批量下载 | 无 | 有 |
| 高光场景 | `scene` 分叉到高光接口 | 只有二创 |

## 排查
- 列表一直转圈 / 空白 → 看 `POST /api/recreate/export/page` 的响应；`localStorage['lightedit-mock']` 不是 `off` 时用的是本地假数据，见 [editor-api-client.md](editor-api-client.md)。
- 「确认入库」只看到本项目的任务 → 外层传了 `projectId`；当前页签壳不传，会看到本人 + 同组的全部任务（默认近 7 天）。
- 进度条不动 → 后端 worker 没领取任务（状态一直是 0 或 1），看 [render-worker.md](render-worker.md)。前端每 3 秒刷新，页面里切走页签不会停。
- 点「确认入库」提示名称已存在 → 名称在 `Material.name` 或其他任务的 `materialName` 里；失败后弹窗会重载详情并把表单重置为新的默认名。
- 产品线 / 语言下拉是空的 → `ConfirmStorage` 挂载时顺序请求 `GET /api/product-lines` 和 `GET /api/languages`，**任何一个失败就静默吞掉**（代码注释写「弹窗里会重新提示」，但弹窗并不会重新请求），并且产品线失败时语言也不会请求。刷新页面重试。
- 选了标签但名称里没有标签代码 → 名称结尾不是 `_ec-序号[-标签]-ztec`，联动不改名；手动在 `ztec` 前补上，后端校验以最终名称为准。
- 没有「退回重做」按钮 → `canReturn` 为 false：状态不是待确认，或任务所属项目不是当前用户的。
- 没有「取消入库」按钮 → `canCancelConfirm` 为 false：只有入库人本人、且状态为已入库可以取消。
- 退回重做后编辑器里时间线是空的 → 看后端返回的 `request.editorState`，以及 [editor-overview.md](editor-overview.md) 里 `restore` 的说明。
- 批量下载只下了一部分 → 浏览器拦截了连续下载，在地址栏允许该站点「多个文件下载」；只有状态 2 的任务有下载地址，其余被后端静默跳过。
