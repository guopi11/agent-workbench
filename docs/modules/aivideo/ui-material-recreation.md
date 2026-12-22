---
title: 素材二创页面与工作台组件
type: page
summary: /material-recreation 页：前贴三步工作台、虚拟人像库、短剧解说工作台、任务历史抽屉，以及任务创建与轮询的前端封装
files:
  - app/pages/material-recreation/index.vue
  - app/components/material-recreation/
  - app/composables/aivideo/useAiVideo.ts
routes: [/material-recreation]
keywords: [素材二创页, 前贴生成, 三步, 虚拟人像, 短剧解说, 任务历史, 状态面板, 镜头表, 保存到前贴库, 轮询, useTaskPolling, useRequestId, 额度, PreRollWorkbench, DramaRecapWorkbench]
related: [aivideo/overview.md, aivideo/task-service.md, aivideo/capabilities.md, aivideo/portraits-assets.md, aivideo/drama-search.md, patch-library/patch-library-backend.md]
owner: S3
updated: 2026-12-22
---

# 素材二创页面与工作台组件

权限 `putin:aivideo:use`；没有权限显示 403 结果页。三个页签用 `show:lazy`：首次打开才挂载，之后保留状态。

## 页面骨架（`pages/material-recreation/index.vue`）
- 页面挂载时取一次额度（`useAiVideoApi().loadQuota()`，共享状态 `aivideo-quota`），工作台在提交 / 失败 / 取消后发 `refresh-quota` 通知刷新。
- 「任务历史」抽屉里点一条任务 → `restore(detail)`：前贴三项（文案 / 分镜 / 视频）回到「前贴生成」页签并恢复到对应步骤继续轮询，其余回到「短剧解说」。

## 组件
| 组件 | 做什么 |
|---|---|
| `PreRollWorkbench` | 三步：① 创意文案（本地 Qwen 生成候选，选一个）→ ② 分镜图（编辑镜头表，生成分镜图，选一张当参考）→ ③ Seedance 视频（计额度，可选虚拟人像、音色）。每一步有独立任务和轮询，右侧状态面板跟随当前步骤。共享目标时长和 Seedance 模型（模型决定时长上限，存 localStorage） |
| `ShotEditor` | 镜头表编辑：镜号自动重排，总时长与目标时长实时对照。校验与后端 `validateShots` 一致 |
| `TaskStatusPanel` | 右侧状态面板：状态、阶段、进度、任务 ID、耗时、错误与 warnings；排队 / 处理中可取消 |
| `DramaRecapWorkbench` | 腾讯解说（多视频有序输入）/ 火山解说（单视频分片）/ 火山擦字幕。视频来源三选一：站内地址、本地上传、正片来源（按剧目选集）。非腾讯能力只用第 1 个视频 |
| `DramaSearchSelector` | 远程搜剧下拉，选中后带回剧编码、剧名和 `formatDramaInfo` 拼好的短剧信息。画布里的「AI 写前贴」抽屉也复用它 |
| `PortraitLibrary` | 虚拟人像：上传图片 / 视频、状态、删除；存在处理中记录时每 15 秒自动刷新 |
| `TaskHistoryDrawer` | 历史：按能力 / 状态 / 时间筛选，游标分页「加载更多」，点击查看或恢复 |
| `SaveToLibraryModal` | 把成功的前贴视频保存到前贴库（名称 ≤ 200、语言、产品线、可选关联剧目）；需要前贴库编辑权限，接口见 [前贴库后端](../patch-library/patch-library-backend.md) |

## 前端封装（`composables/aivideo/useAiVideo.ts`）
- `TASK_PATHS`：能力 → 创建路径；详情路径是它加 `/get`。
- `useRequestId(prefix)`：见 [总览](overview.md#幂等与冲突)。提交按钮必须用 `ensure(payload)` 取 id、成功 `settle()`、失败 `settle(err)`，返回 true 表示「结果不确定」，界面提示「本次提交未确认成功，保留原请求 ID，可直接重试」。
- `useTaskPolling(onDone)`：`start(capability, taskId)` 开始轮询；首轮 1.5 秒后查，之后按 `POLL_INTERVAL_MS`；失败退避；404 停止；卸载自动停。
- `taskErrorText(task)`：稳定错误码 → 中文（`AI_VIDEO_ERROR_TEXT`），未知错误码按能力兜底，不直接展示英文供应商消息。
- `formatDramaInfo(item)`：剧目信息拼成多行文本。

## 约定与坑
- 子目录 composables 不会被 Nuxt 自动导入，一律 `import … from '~/composables/aivideo/useAiVideo'`；组件也用显式导入（自动命名会带目录前缀）。
- 页面类型直接 `import type … from '#shared/aivideo'`，不要在前端重复定义限额。
- 前端校验只是提前提示，后端会再校验一次；两边文案来自同一个 `AI_VIDEO_MESSAGES`。

## 排查
- 提交后没反应：看浏览器网络面板里创建接口的状态；409 多半是 `requestId` 复用但参数变了。
- 轮询一直转圈：`TaskStatusPanel` 里看 `pollError`；任务状态停在 `QUEUED` 说明 [worker](worker.md) 没推进。
- 恢复历史任务后步骤不对：`restore()` 按 `capabilityType` 决定回到哪一步，`PRE_ROLL_TEXT` 回第 1 步，`STORYBOARD_IMAGE` 第 2 步，`SEEDANCE_VIDEO` 第 3 步。
- 额度显示为空：用户没有权限或接口失败（`loadQuota` 静默忽略错误）。
- 浏览器验证：`node verify/clear-rate.mjs 1` 后跑 `SKIP_LLM=1 node verify/aivideo-ui-test.mjs`（20 项）。
