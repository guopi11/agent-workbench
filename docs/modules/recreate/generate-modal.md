---
title: 二创画布 · 生成弹窗
type: component
summary: 从草稿打开的手动生成面板：选模型、比例、分辨率、时长、数量，预估积分并提交 /api/recreate/generate/tasks
files:
  - app/components/recreate/GenerateModal.vue
apis:
  - GET /api/recreate/generate/options
  - POST /api/recreate/generate/tasks
tables: [GenerateModel, GenerateTask]
keywords: [生成弹窗, GenerateModal, 生成面板, 手动生成, 生图, 生视频, 模型选择, 积分预估, generate-composer, 提示词, 失败测试]
related: [recreate/generate-api.md, recreate/generate-service.md, recreate/project-page.md, recreate/canvas-model.md]
owner: 集成
updated: 2026-12-23
---

# 二创画布 · 生成弹窗

## 作用
画布上点草稿节点的「生成」，或失败结果节点的「重试」时打开（`AiProductionTab` 的 `onAction('generate' / 'retry')`）。样式对齐原项目的生成输入框：深色卡片（`#1c2226`，圆角 20）、顶部类型切换和关闭、参考图缩略条、大提示词框、底部模型下拉 + 规格气泡 + 预计积分 + 圆形发送键。用户在这里确认模型和参数，提交后由服务端冻结积分、创建任务、把结果卡放到草稿所连的素材组里。助手提交生成走另一条路（工具 `submit_generation`），共用同一个服务端函数，见 [生成服务](generate-service.md)。

## 组件清单
| 项 | 说明 |
|---|---|
| props | `show`、`projectId`、`materialNodeId`（草稿所连素材组的 ID，没连为 `null`）、`references`（该素材组的参考素材，只用来在顶部显示缩略图，最多 9 个）、`draft`（草稿节点；「重试」时是只有 `kind / prompt / purpose`、没有 `id` 的对象，可空） |
| emits | `update:show`、`submitted`（提交成功后触发，页面据此 `sync` 画布并刷新积分） |
| 数据 | `useFetch('/api/recreate/generate/options', { server: false, lazy: true })`，**不 await**：组件在页签里按需挂载，异步 setup 需要外层 `Suspense`，不加 await 就不依赖它；模型列表到达前下拉是空的，到达后 `watch(model, …, { immediate: true })` 补默认值 |
| 测试钩子 | 发送键 `data-testid="composer-send"`、`aria-label="提交生成"`；规格气泡 `composer-spec`；参考图条 `composer-refs` |

## 状态与数据流
- 表单 `form`：`kind / model / prompt / ratio / resolution / count / duration / purpose`。每次 `show` 变成 true 时用草稿重置：`prompt`、`purpose`、`params.model / count / ratio / resolution / duration`，没有就用默认（`9:16`、`1080p`、1 张、5 秒）。
- 选了模型之后（`watch(model)`）把不被该模型支持的比例、分辨率、时长改成该模型的第一个选项，并把数量压到 `maxCount` 以内。
- 预估积分 `cost = pointsPerUnit × count × (视频 ? duration : 1)`，**与服务端公式一致**，但只是提示；实际扣多少以服务端为准（模型被禁用、单价改了都可能不同）。
- 提交：`POST /api/recreate/generate/tasks`，成功后提示 `已提交，消耗 N 积分`，触发 `submitted`，关闭弹窗；失败弹 `errorText`（积分不足 402、同时生成超限 429、`Validation Error` 400 等，文案见 [生成接口](generate-api.md)）。

## 关键实现与约定
- **弹窗里的修改不会写回草稿**。提示词和参数只用于这次提交；草稿节点本身保持原样，再次打开看到的还是草稿里的内容。想保留改动，要在画布上改草稿（助手的 `set_draft_prompt` 或 `draft.setPrompt`），页面目前没有“编辑草稿提示词”的入口。
- **提交后草稿不会消失**，也不会变成结果；结果卡以新节点出现在素材组下（`draftNodeId` 只记录在 `GenerateTask` 上，供助手重试时使用）。
- 草稿节点（有 `id`）打开时「类型」单选框是禁用的（草稿已经决定了是图片还是视频）；「重试」打开时没有草稿 ID，可以改类型，但提交不带 `draftNodeId`。
- 提示词输入框的占位文字提示了测试开关：**提示词含「失败测试」会让该任务模拟失败并退回积分**（见 [生成 worker](generate-worker.md)）。这是 mock provider 的行为，换成真实服务时要去掉。
- 数量输入框最大值取模型的 `maxCount`（种子数据：图片 4、视频 2）。

## 样式与交互细节
- 宽 600px 的卡片式模态框（`preset="card"`，所以外层类名仍是 `.n-modal`）；底部：模型下拉、规格气泡（`9:16 · 1080p · 1张`，点开改比例 / 分辨率 / 时长 / 数量）、「失败自动退回积分」、圆形发送键（右上角角标是预计积分 `💎N`）。发送键在提示词为空（去空格后）时禁用。「用途」是提示词下面一行小输入框，可不填。
- 比例、分辨率、时长下拉的选项都来自所选模型，没有全局默认列表。
- 原版输入框里的「@」引用没有移植。

## 与原版的差异
- 原版的生成面板（`generate-composer.vue`，约 45KB）带提示词里 @ 引用素材、草稿缓存（`composer-draft`）、参考图放大、尺寸探测、任务详情面板；这里只有基本参数表单。
- 原版积分按组织账号、冻结单（hold）与流水分表管理；这里是 `User.points` 加一张 `PointsLedger`，见 [生成服务](generate-service.md)。

## 排查
- 提交后弹「Validation Error」（**按代码推演，未在浏览器复现**）→ 新建的草稿没有 `params`，打开弹窗时 `form.model` 被重置为空串；如果默认模型恰好是列表第一项，`model` 这个 computed 的值没变，`watch(model)` 不触发，`form.model` 就一直是空的，下拉框显示为空，提交时 `model` 为空被 zod 拒绝。手动在下拉里选一次模型即可绕过。种子里的草稿带有 `params.model`，不会遇到。
- 提示 `请先把草稿连到素材组` → `materialNodeId` 为空；页面打开弹窗前已经检查过，正常不会出现。
- 积分够但提示 `积分不足，本次需要 N 积分` → 估算用的单价和服务端当前的 `GenerateModel.pointsPerUnit` 不一致，刷新页面重新取 `options`。
- 模型下拉是空的 → `GET /api/recreate/generate/options` 没有返回启用的模型（`GenerateModel` 没有种子，或全被禁用）。
- 提交成功但画布上没有结果卡 → 放置失败，由 [生成 worker](generate-worker.md) 的补偿步骤在 30 秒后重试。
