---
title: 画布「AI 写前贴」抽屉
type: component
summary: 二创画布工具栏里的抽屉，复用素材二创的前贴文案能力生成候选，选中的候选作为新的前贴文案节点加到画布
files:
  - app/components/recreate/PrerollTextDrawer.vue
keywords: [AI 写前贴, 前贴文案抽屉, 画布, copy.create, PRE_ROLL_TEXT, PrerollTextDrawer, 前贴创意]
related: [aivideo/capabilities.md, aivideo/ui-material-recreation.md, recreate/canvas.md]
owner: S3
updated: 2026-12-22
---

# 画布「AI 写前贴」抽屉

## 职责与边界
- 在二创工作台「AI制作」页签（`AiProductionTab`，见 [AI 制作页签](../recreate/project-page.md)）里，左上角项目条上的「AI 写前贴」按钮打开（只读的别人项目里不显示）。需要权限 `putin:aivideo:use`，没有权限不显示按钮。
- 只做「前贴文案」这一步：提交 `PRE_ROLL_TEXT` 任务、轮询、展示候选、把选中的候选加成画布上的文案节点。分镜图和视频不在这里做，去「素材二创」页继续。
- 页面不新增后端接口：创建 / 轮询用 `useAiVideoApi` 和 `useTaskPolling`，加节点走画布操作 `copy.create`（由页面的 `run()` 执行，和「+ 前贴文案」按钮同一条路径）。

## 输入
- 短剧信息：打开时若为空，用当前项目关联剧目的 `剧名（编码）` 预填；也可以用顶部的剧目搜索（复用 `DramaSearchSelector`）带入完整信息。
- 参考前贴：每行一条，**至少一条**（后端要求 `referencePreRolls` 非空）。
- 候选数 5~8。时长固定 15 秒，模型固定 `gpt-5.6-terra`（只进快照，实际走本地 Qwen）。

## 输出到画布
候选内容 = 创意摘要（`contentText`）+ 换行 + 英文旁白（`narrationText`），截到 `CANVAS_LIMITS.maxCopyChars`（500）；用途名 `前贴创意N`（≤ 20 字）。加过的候选按钮变灰，避免重复加。

## 为什么没有「创作助手工具 generate_preroll_candidates」
创作助手本来就能用同一个本地模型写文案并 `create_copy`，再加一个工具只是重复，还会改变助手的工具集、需要重新跑 29 项真实模型评测。所以只做界面入口，不动助手。

## 排查
- 点「生成候选」提示「请至少填一条参考前贴」：前端校验，参考前贴为空。
- 生成很慢：本地模型同一时刻只处理一个文本任务，5~8 个候选要几分钟；任务进度看 [素材二创的任务历史](ui-material-recreation.md)。
- 候选加到画布失败：看 `copy.create` 的错误（画布文案数量上限 `CANVAS_LIMITS.maxCopies`）。
