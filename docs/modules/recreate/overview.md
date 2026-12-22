---
title: 二创工作台总览
type: overview
summary: 二创工作台的四块能力（AI 制作画布、创作助手、生成与积分、轻加工 + 确认入库）怎么串起来，权限码、数据流和各篇文档入口
keywords: [二创工作台, 二创, 画布, 创作助手, 生成, 积分, 轻加工, 确认入库, 前贴, 项目, 总览, recreate, derivative-work]
related: [recreate/project-list-page.md, recreate/project-page-shell.md, recreate/project-page.md, recreate/canvas.md, recreate/assistant.md, recreate/generation.md, lightedit/editor-overview.md, lightedit/ui-confirm-storage.md, aivideo/canvas-preroll-drawer.md]
owner: 集成
updated: 2026-12-23
---

# 二创工作台总览

二创工作台是设计师做「前贴」（正片前 3~10 秒的引流片段）的地方。原版是 manager 里的 derivative-work 页面加外部 drama-agent 服务；本项目合成一个 Nuxt 应用，助手和 manager 在同一个进程里，工具直接调用画布操作与生成服务。

## 一个项目里有什么
入口 `/recreate` 是一个页面四个页签（页签壳见 [页签壳](project-page-shell.md)，当前项目由 `?projectId=` 决定，旧地址 `/recreate/:id` 会跳转过来）：

| 页签 | 作用 | 文档 |
|---|---|---|
| 任务列表 | 项目卡片网格：筛选（默认最近 7 天 + 仅本人）、新建 / 编辑 / 复制 / 删除、分页；同设计组成员的项目可见，非创建人只能复制 | [任务列表](project-list-page.md)、[项目接口](projects-api.md) |
| AI制作 | 深色画布：前贴文案 → 素材组 → 草稿 → 生成结果；浮动工具条；右侧可收起的创作助手；「AI 写前贴」抽屉。别人的项目只读 | [AI 制作页签](project-page.md)、[画布](canvas.md)、[创作助手](assistant.md)、[生成与积分](generation.md)、[AI 写前贴抽屉](../aivideo/canvas-preroll-drawer.md) |
| 轻加工 | 剪辑器：把画布里生成的视频、正片、已投放素材剪成成片并导出 | [剪辑器总览](../lightedit/editor-overview.md) |
| 确认入库 | 看导出任务（本人 + 同设计组，不限项目），确认入库 / 取消入库 / 退回重做 | [确认入库](../lightedit/ui-confirm-storage.md) |

## 数据流
```
个人资产 / 人物资产 ─┐
                    ├→ 素材组 ──→ 草稿 ──提交生成──→ 生成任务（冻结积分）──worker──→ 结果节点（图 / 视频，入个人资产）
前贴文案 ───────────┘                                                          │
                                                                               ├→ 轻加工「AI 视频」列表 → 时间线 → 导出任务 → 确认入库 → Material
创作助手（LangGraph）──读写画布、提交生成、向用户提问 / 确认──────────────────────┘
```
- 画布数据整个存在 `RecreateProject.canvas`（JSON），每次改动版本号 +1 并写 `CanvasChange`；前端每 2 秒按版本号补拉。用户编辑、助手操作、生成结果放置都走同一个 `applyCanvasOp`。
- 生成走 mock provider：用本机 FFmpeg 合成真实图片 / mp4，成品登记到个人资产，所以后面的轻加工能真剪真导。

## 权限
| 权限码 | 能做什么 |
|---|---|
| 登录即可 | 项目、画布、手动生成、个人资产、积分 |
| `putin:recreate:assistant` | 创作助手（线程、运行、卡片） |
| `putin:recreate:lightedit` | 轻加工与确认入库页签（没有这个权限不显示这两个页签） |
| `putin:aivideo:use` | 画布上的「AI 写前贴」入口、素材二创页 |

项目的**读**范围是本人 + 同设计组成员（管理员全部）：任务列表、详情、变更补拉可以读同组的项目（只读视图）；**写**（画布操作、改信息、删除、生成、创作助手）只认创建人，同组成员得到 403 或 404；其他组一律 404。复制是例外：能读就能复制，新项目归复制人。详见 [项目接口](projects-api.md)。

## 约定
- 时间列由应用传参，不用数据库 `now()`（`timestamp` 不带时区，数据库时区不是 UTC 时会差 8 小时）。
- 助手可以删除 / 断开节点，但必须先出确认卡，用户批准后才执行。

## 排查
- 项目页一片空白：看 `/api/recreate/projects/:id` 是否 404（项目不是本人或同组的，或已删除）。
- 画布不更新：看网络面板里 `changes?after=` 轮询是否在跑；版本号没变说明没有新变更。
- 想知道某个文件属于哪篇文档：[LOOKUP](../LOOKUP.md)。
