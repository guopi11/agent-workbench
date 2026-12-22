---
title: 前贴库页面与组件
type: page
summary: /patch-library 页：列表筛选、上传 / 编辑前贴、详情（前贴分析与 AI 视频组）、上传 AI 视频、标签管理，及接口封装 usePatchLibrary
files:
  - app/pages/patch-library/index.vue
  - app/components/patch-library/
  - app/composables/aivideo/usePatchLibrary.ts
routes: [/patch-library]
keywords: [前贴库页, 贴片列表, 上传贴片, 编辑贴片, 详情, 前贴分析, AI 视频组, 标签管理, usePatchLibrary, PatchFormModal, PatchDetailModal, 上传 AI 视频, 使用须知]
related: [patch-library/patch-library-backend.md, aivideo/ui-material-recreation.md, aivideo/overview.md]
owner: S3
updated: 2026-12-22
---

# 前贴库页面与组件

原版 `/campaign/material/preroll` 的迁移。页面按权限显示按钮：查看 `content:patchLibrary:view`，上传 / 编辑 / 删除 / 标签 `content:patchLibrary:edit`；编辑和删除另限本人或管理员（后端也校验）。

## 页面（`pages/patch-library/index.vue`）
- 顶部筛选：名称、贴片 ID（`patch_yyyyMMdd_NNN`）、标签（多选，命中任一）、时长档位、内容类型（AI 前贴 / AI 原片 / 普通原片）；重置后回第一页。
- 列表：封面、名称、标签、时长、产品线、上传人、操作（查看 / 编辑 / 删除，没权限的按钮不渲染）。
- 按钮：「上传贴片」「上传 AI 视频」「标签管理」，只有编辑权限才显示。

## 组件
| 组件 | 做什么 |
|---|---|
| `PatchFormModal` | 上传 / 编辑前贴：先上传视频（拿 `url / fileMd5 / videoDuration / coverUrl`），再填名称、文案、标签（1~6 个，可新建）、产品线、起止时间、使用级别与须知。**没填完点「创建」不提交**，逐项提示；选「建议修改 / 必须修改」必须填使用须知 |
| `PatchDetailModal` | 详情：播放器、文案、标签、关联剧目、AI 视频组（播放、删除、改组名）、前贴分析区 |
| `PatchAnalysisSection` | 前贴分析：选输出模式（分段提示词 / 合并提示词），提交 → 轮询 → 展示结构化分析和可复制的 Seedance 分段提示词；同区间同模式复用已有结果，可「重新分析」；排队时显示队列位置 |
| `AiVideoUploadModal` | 给一条前贴上传一组 AI 视频：每次 ≤ 50 条，组名可空，可附 AI 提示词 |
| `TagManageModal` | 标签增删（≤ 7 字，删除限创建人或管理员） |

## 前端封装（`composables/aivideo/usePatchLibrary.ts`）
对应 `/api/patch-library/**` 的一组方法（列表、详情、创建、编辑、删除、上传、标签、AI 视频组、分析）。上传返回 `PrerollUploadResult`。类型引用 `#shared/aivideo` 和 `~~/server/aivideo/types`（只用类型，不会把服务端代码打进前端）。

## 约定
- 子目录 composables 不会被自动导入，显式 `import { usePatchLibrary } from '~/composables/aivideo/usePatchLibrary'`。
- 从素材二创页「保存到前贴库」进来的记录，内容类型是 AI 前贴，详情里能看到来源任务。

## 排查
- 页面显示「没有权限」：账号缺 `content:patchLibrary:view`。
- 看得到列表但没有「上传贴片」：缺 `content:patchLibrary:edit`（designer2 就是这样）。
- 上传视频后创建失败「视频不存在…」：上传没走站内接口；重新选择文件上传。
- 分析区一直排队：本地模型同一时刻只处理一个文本任务，见 [前贴库后端](patch-library-backend.md#前贴分析preroll_analysis)。
- 浏览器验证：`node verify/clear-rate.mjs 1` 后跑 `SKIP_LLM=1 node verify/aivideo-ui-test.mjs`，截图在 `verify/screens-aivideo/`。
